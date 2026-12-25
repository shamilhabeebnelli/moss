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

const fixture = resolve("test/fixtures/host/env.moss");
const environment = { ...process.env, MOSS_TEST_VALUE: "from the environment" };

const onJavaScript = () => spawnSync("node", [resolve("bin/moss.js"), fixture], { encoding: "utf8", env: environment });

const onRust = () => {
  const directory = mkdtempSync(join(tmpdir(), "moss-env-"));
  writeFileSync(join(directory, "program.json"), encodeBytecode(compileModules(loadModules(fixture))));
  return spawnSync(resolve(BINARY), ["--bytecode", "program.json"], { cwd: directory, encoding: "utf8", env: environment });
};

test("env() gives the same answers on both engines", { skip }, () => {
  const reference = onJavaScript();
  assert.equal(reference.stderr.trim(), "", reference.stderr);
  assert.equal(reference.status, 0);
  const mine = onRust();
  assert.equal(mine.stderr.trim(), "", mine.stderr);
  assert.equal(mine.status, 0);
  assert.equal(mine.stdout, reference.stdout);
  assert.match(mine.stdout, /set: from the environment/);
  assert.match(mine.stdout, /unset: nil/);
});
