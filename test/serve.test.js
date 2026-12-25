import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { request as httpRequest } from "node:http";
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

const fixture = resolve("test/fixtures/host/serve.moss");

const waitForListening = (child) => new Promise((done, fail) => {
  let seen = "";
  const look = (chunk) => {
    seen += chunk;
    if (seen.includes("listening")) done(seen);
  };
  child.stdout.on("data", look);
  child.stderr.on("data", look);
  child.on("exit", (code) => fail(new Error(`the server exited with ${code}: ${seen}`)));
  setTimeout(() => fail(new Error(`the server did not start: ${seen}`)), 20000);
});

const startServer = async (offset) => {
  const port = 8700 + offset + Math.floor(Math.random() * 90);
  const directory = mkdtempSync(join(tmpdir(), "moss-serve-"));
  writeFileSync(join(directory, "port.txt"), String(port));
  const child = spawn("node", [resolve("bin/moss.js"), "--serve", fixture], { cwd: directory, stdio: ["ignore", "pipe", "pipe"] });
  await waitForListening(child);
  return { port, directory, stop: () => child.kill() };
};

const startRustServer = async (offset) => {
  const port = 8700 + offset + Math.floor(Math.random() * 90);
  const directory = mkdtempSync(join(tmpdir(), "moss-serve-rs-"));
  writeFileSync(join(directory, "port.txt"), String(port));
  writeFileSync(join(directory, "program.json"), encodeBytecode(compileModules(loadModules(fixture))));
  const child = spawn(resolve(BINARY), ["--serve", "program.json"], { cwd: directory, stdio: ["ignore", "pipe", "pipe"] });
  await waitForListening(child);
  return { port, directory, stop: () => child.kill() };
};

const ask = async (port, path, options = {}) => {
  const answer = await fetch(`http://127.0.0.1:${port}${path}`, options);
  return { status: answer.status, type: answer.headers.get("content-type"), body: await answer.text() };
};

const askChunked = (port, path, pieces) => new Promise((done, fail) => {
  const call = httpRequest({ host: "127.0.0.1", port, path, method: "POST", headers: { "transfer-encoding": "chunked" } }, (response) => {
    let body = "";
    response.on("data", (chunk) => { body += chunk; });
    response.on("end", () => done({ status: response.statusCode, type: response.headers["content-type"], body }));
  });
  call.on("error", fail);
  for (const piece of pieces) call.write(piece);
  call.end();
});

const cases = [
  ["a route with a query", "/hello?name=moss", {}],
  ["a post with a body", "/echo", { method: "POST", body: "payload" }],
  ["a request header", "/header", { headers: { "x-moss": "yes" } }],
  ["a redirect", "/moved", { redirect: "manual" }],
  ["a missing page", "/missing", {}],
  ["a handler that fails", "/boom", {}],
];

test("a served program answers the same on both engines", { skip }, async () => {
  const onJavaScript = await startServer(0);
  const onRust = await startRustServer(100);
  try {
    for (const [name, path, options] of cases) {
      const reference = await ask(onJavaScript.port, path, options);
      const mine = await ask(onRust.port, path, options);
      assert.deepEqual(mine, reference, name);
    }
    const chunkedReference = await askChunked(onJavaScript.port, "/echo", ["chunked ", "payload"]);
    const chunkedMine = await askChunked(onRust.port, "/echo", ["chunked ", "payload"]);
    assert.deepEqual(chunkedMine, chunkedReference, "a chunked request body");
    assert.match(chunkedMine.body, /POST chunked payload/);
  } finally {
    onJavaScript.stop();
    onRust.stop();
  }
});

test("a failing handler answers with the same 500 and the same words", { skip }, async () => {
  const onJavaScript = await startServer(200);
  const onRust = await startRustServer(300);
  try {
    const reference = await ask(onJavaScript.port, "/boom");
    const mine = await ask(onRust.port, "/boom");
    assert.equal(mine.status, 500);
    assert.equal(mine.body, reference.body);
    assert.match(mine.body, /the handler exploded/);
  } finally {
    onJavaScript.stop();
    onRust.stop();
  }
});
