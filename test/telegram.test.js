import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { loadModules } from "../src/modules.js";
import { compileModules } from "../src/compiler.js";
import { run } from "../src/vm.js";
import { requestSync } from "../src/http.js";

const PORT = 8261;
const BASE = `http://127.0.0.1:${PORT}`;
const LOG = "/tmp/telegram-sent.txt";
let server = null;

const runBot = (file = "test/fixtures/bot-check.moss") => {
  const bytecode = compileModules(loadModules(file));
  const env = { MOSS_BOT_TOKEN: "TEST", TELEGRAM_API_BASE: BASE };
  return run(bytecode, { http: requestSync, env: (name) => env[name] }).output.join("\n");
};

before(async () => {
  server = spawn(process.execPath, ["test/fixtures/telegram-fake.js", String(PORT), LOG], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the fake telegram did not start")), 8000);
    server.stdout.on("data", (chunk) => {
      if (String(chunk).includes("telegram fake on")) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
});

after(() => {
  if (server) server.kill();
});

test("the bot answers an update with the right reply", () => {
  const output = runBot();
  assert.match(output, /answered 2/);
  assert.match(output, /seen 2/);
  assert.match(output, /offset 13/);
  const sent = readFileSync(LOG, "utf8").trim().split("\n");
  assert.equal(sent.length, 2);
  assert.match(sent[0], /hello there/);
  assert.match(sent[0], /555/);
  assert.match(sent[1], /only answer/);
});

test("a quiet round is not an error", () => {
  assert.match(runBot(), /second round seen 0/);
});

test("telegram saying no becomes an error with its own words", () => {
  const output = runBot();
  assert.match(output, /telegram said: Bad Request: chat not found/);
});
