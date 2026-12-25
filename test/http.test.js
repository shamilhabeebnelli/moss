import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadModules } from "../src/modules.js";
import { compileModules } from "../src/compiler.js";

const BINARY = "rust/target/release/moss-rs";
const built = existsSync(BINARY);
const skip = built ? false : "run cargo build --release in rust/";

const encodeBytecode = (bytecode) => {
  const encodeConstant = (value) => {
    if (value && typeof value === "object" && Array.isArray(value.code)) {
      return JSON.stringify({ name: value.name, arity: value.arity, params: value.params,
                              code: value.code, lines: value.lines });
    }
    return JSON.stringify(value);
  };
  const constants = bytecode.constants.map(encodeConstant).join(",");
  return `{"code":${JSON.stringify(bytecode.code)},"constants":[${constants}],"lines":${JSON.stringify(bytecode.lines)}}`;
};

const fixture = resolve("test/fixtures/host/http.moss");

const serverPath = resolve("test/fixtures/host/http-server.js");

const startServer = () => new Promise((done, fail) => {
  const child = spawn("node", [serverPath], { stdio: ["ignore", "pipe", "inherit"] });
  let seen = "";
  child.stdout.on("data", (chunk) => {
    seen += chunk;
    const match = /PORT (\d+)/.exec(seen);
    if (match) done({ port: Number(match[1]), stop: () => child.kill() });
  });
  child.on("error", fail);
});

const run = (server, how) => {
  const directory = mkdtempSync(join(tmpdir(), "moss-http-"));
  const port = server.port;
  writeFileSync(join(directory, "url.txt"), `http://127.0.0.1:${port}\nhttp://127.0.0.1:${port + 1}\n`);
  const answer = how(directory);
  return { output: answer.stdout, error: answer.stderr, status: answer.status };
};

const onJavaScript = (server) => run(server, (directory) =>
  spawnSync("node", [resolve("bin/moss.js"), fixture], { cwd: directory, encoding: "utf8" }));

const onRust = (server) => run(server, (directory) => {
  const bytecode = compileModules(loadModules(fixture));
  const path = join(directory, "http.json");
  writeFileSync(path, encodeBytecode(bytecode));
  return spawnSync(resolve(BINARY), ["--bytecode", path], { cwd: directory, encoding: "utf8" });
});

test("http gives the same answers on both engines", { skip }, async () => {
  const server = await startServer();
  try {
    const reference = onJavaScript(server);
    assert.equal(reference.error.trim(), "", reference.error);
    assert.equal(reference.status, 0);
    const mine = onRust(server);
    assert.equal(mine.error.trim(), "", mine.error);
    assert.equal(mine.status, 0);
    assert.equal(mine.output, reference.output);
    assert.match(mine.output, /hello from the server/);
    assert.match(mine.output, /chunk one chunk two/);
    assert.match(mine.output, /POST application\/x-www-form-urlencoded field=value/);
    assert.match(mine.output, /AAEC\+vv\/\/|AAEC\+vv/);
    assert.match(mine.output, /not here/);
    assert.match(mine.output, /refused: connect ECONNREFUSED 127\.0\.0\.1:\d+/);
  } finally {
    server.stop();
  }
});
