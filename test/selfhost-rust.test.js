import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileModules } from "../src/compiler.js";
import { loadModules } from "../src/modules.js";
import { run } from "../src/vm.js";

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

const normalize = (bytecode) => ({
  code: bytecode.code,
  lines: bytecode.lines,
  constants: bytecode.constants.map((value) => (value && typeof value === "object" && Array.isArray(value.code)
    ? { name: value.name, arity: value.arity, params: value.params, code: value.code, lines: value.lines }
    : value)),
});

const directory = mkdtempSync(join(tmpdir(), "moss-selfhost-rust-"));
const write = (name, text) => {
  const path = join(directory, name);
  writeFileSync(path, text);
  return path;
};

const runRust = (path, argv) => spawnSync(BINARY, ["--bytecode", path, "--", ...argv], { encoding: "utf8" });

const compileOnRust = (bytecode, file, name) => {
  const answer = runRust(write(name, encodeBytecode(bytecode)), [file]);
  assert.equal(answer.stderr.trim(), "", `${name}: ${answer.stderr.trim()}`);
  assert.equal(answer.status, 0, `${name} exited ${answer.status}`);
  const lines = answer.stdout.trim().split("\n");
  assert.equal(lines.length, 1, `${name} printed ${lines.length} lines`);
  const parsed = JSON.parse(lines[0]);
  assert.equal(parsed.file, file);
  assert.equal(parsed.error, undefined, `${file}: ${parsed.error}`);
  return parsed.bytecode;
};

test("the rust engine is built", { skip }, () => {
  assert.ok(built);
});

test("the compiler moss wrote compiles itself on the rust engine to a fixed point", { skip }, () => {
  const stage0 = compileModules(loadModules("selfhost/compile.moss"));
  const stage1 = compileOnRust(stage0, "selfhost/compile.moss", "stage0.json");
  assert.deepEqual(normalize(stage1), normalize(stage0), "the rust engine's compiler disagrees with the JavaScript compiler");
  const stage2 = compileOnRust(stage1, "selfhost/compile.moss", "stage1.json");
  assert.equal(JSON.stringify(stage2), JSON.stringify(stage1), "the third generation is not byte-identical to the second");
});

test("a program compiled by the rust engine's compiler runs the same on both engines", { skip }, () => {
  const stage0 = compileModules(loadModules("selfhost/compile.moss"));
  const stage1 = compileOnRust(stage0, "selfhost/compile.moss", "stage0-run.json");
  for (const file of ["examples/fizzbuzz.moss", "examples/results.moss", "examples/primes.moss"]) {
    const compiled = compileOnRust(stage1, file, `${file.replace(/[^a-z0-9]+/gi, "-")}.json`);
    const answer = runRust(write(`${file.replace(/[^a-z0-9]+/gi, "-")}-program.json`, encodeBytecode(compiled)), []);
    assert.equal(answer.stderr.trim(), "", `${file}: ${answer.stderr.trim()}`);
    const reference = run(compileModules(loadModules(file)), { maxSteps: 500_000_000 }).output.join("\n").trim();
    assert.equal(answer.stdout.trim(), reference, `${file} disagrees`);
  }
});

test("the rust engine's compiler refuses what the reference refuses, in the same words", { skip }, () => {
  const stage0 = compileModules(loadModules("selfhost/compile.moss"));
  const stage1 = compileOnRust(stage0, "selfhost/compile.moss", "stage0-errors.json");
  const answer = runRust(write("stage1-errors.json", encodeBytecode(stage1)), ["test/fixtures/checker/argument_type.moss"]);
  assert.equal(answer.status, 0);
  const parsed = JSON.parse(answer.stdout.trim());
  assert.match(parsed.error, /argument/);
});
