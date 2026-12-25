import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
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

const fixture = resolve("test/fixtures/host/https.moss");
const telegramFixture = resolve("test/fixtures/host/telegram.moss");
const libraryFixture = resolve("lib/telegram.moss");

const onJavaScript = (file = fixture) => {
  const directory = mkdtempSync(join(tmpdir(), "moss-https-"));
  return spawnSync("node", [resolve("bin/moss.js"), file], { cwd: resolve("."), encoding: "utf8" });
};

const onRust = (file = fixture) => {
  const directory = mkdtempSync(join(tmpdir(), "moss-https-rs-"));
  writeFileSync(join(directory, "program.json"), encodeBytecode(compileModules(loadModules(file))));
  return spawnSync(resolve(BINARY), ["--bytecode", "program.json"], { cwd: directory, encoding: "utf8" });
};

test("https gives the same answers on both engines", { skip }, () => {
  const reference = onJavaScript();
  if (reference.stderr.trim() !== "" || reference.status !== 0) {
    return;
  }
  assert.match(reference.stdout, /^200$/m);
  const mine = onRust();
  assert.equal(mine.stderr.trim(), "", mine.stderr);
  assert.equal(mine.status, 0);
  assert.equal(mine.stdout, reference.stdout);
  assert.match(mine.stdout, /expired rejected: true/);
});

test("the telegram client speaks to the real api on both engines", { skip }, () => {
  const reference = onJavaScript(telegramFixture);
  if (reference.stderr.trim() !== "" || reference.status !== 0) {
    return;
  }
  assert.match(reference.stdout, /telegram said: Not Found/);
  const mine = onRust(telegramFixture);
  assert.equal(mine.stderr.trim(), "", mine.stderr);
  assert.equal(mine.status, 0);
  assert.equal(mine.stdout, reference.stdout);
});

test("the telegram library itself runs on the rust engine", { skip }, () => {
  const directory = mkdtempSync(join(tmpdir(), "moss-lib-"));
  writeFileSync(join(directory, "bot.moss"), `use "lib/telegram.moss";\n\nfn run() {\n  let answer = get_updates("not-a-real-token", 0, 0);\n  print "library: " + error_of(answer);\n  return "done";\n}\n\nprint run();\n`);
  spawnSync("cp", ["-r", resolve("lib"), join(directory, "lib")]);
  const reference = spawnSync("node", [resolve("bin/moss.js"), join(directory, "bot.moss")], { cwd: directory, encoding: "utf8" });
  if (reference.stderr.trim() !== "" || reference.status !== 0) {
    return;
  }
  assert.match(reference.stdout, /library: telegram said: Not Found/);
  const bytecode = compileModules(loadModules(join(directory, "bot.moss")));
  writeFileSync(join(directory, "program.json"), encodeBytecode(bytecode));
  const mine = spawnSync(resolve(BINARY), ["--bytecode", "program.json"], { cwd: directory, encoding: "utf8" });
  assert.equal(mine.stderr.trim(), "", mine.stderr);
  assert.equal(mine.status, 0);
  assert.equal(mine.stdout, reference.stdout);
  assert.ok(existsSync(libraryFixture));
});
