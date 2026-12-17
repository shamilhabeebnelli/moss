import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PROGRAM = `
fn handle(req) {
  if (req.path == "/") {
    return {status: 200, body: "home", type: "text/plain"};
  }
  if (req.path == "/echo") {
    return {status: 200, body: "name " + req.query["name"], type: "text/plain"};
  }
  if (req.path == "/json") {
    return {status: 201, body: json_stringify({path: req.path, method: req.method}), type: "application/json"};
  }
  return {status: 404, body: "missing", type: "text/plain"};
}

serve(PORT, handle);
`;

const startServer = async () => {
  const port = 8200 + Math.floor(Math.random() * 400);
  const directory = mkdtempSync(join(tmpdir(), "moss-server-"));
  const file = join(directory, "app.moss");
  writeFileSync(file, PROGRAM.replace("PORT", String(port)));
  const child = spawn(process.execPath, ["bin/moss.js", "--serve", file], { stdio: ["ignore", "pipe", "pipe"] });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the server did not start")), 8000);
    child.stdout.on("data", (chunk) => {
      if (String(chunk).includes("listening")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on("data", (chunk) => {
      clearTimeout(timer);
      reject(new Error(String(chunk)));
    });
  });
  return { child, port };
};

test("a moss program answers http requests", async () => {
  const { child, port } = await startServer();
  try {
    const home = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(home.status, 200);
    assert.equal(await home.text(), "home");

    const echo = await fetch(`http://127.0.0.1:${port}/echo?name=shamil`);
    assert.equal(await echo.text(), "name shamil");

    const json = await fetch(`http://127.0.0.1:${port}/json`);
    assert.equal(json.status, 201);
    assert.deepEqual(await json.json(), { path: "/json", method: "GET" });

    const missing = await fetch(`http://127.0.0.1:${port}/nope`);
    assert.equal(missing.status, 404);
    assert.equal(await missing.text(), "missing");
  } finally {
    child.kill();
  }
});

test("a program that never calls serve says so", async () => {
  const directory = mkdtempSync(join(tmpdir(), "moss-server-"));
  const file = join(directory, "plain.moss");
  writeFileSync(file, 'print("no server here");');
  const child = spawn(process.execPath, ["bin/moss.js", "--serve", file], { stdio: ["ignore", "pipe", "pipe"] });
  const code = await new Promise((resolve) => child.on("exit", resolve));
  assert.equal(code, 1);
});
