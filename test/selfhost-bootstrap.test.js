import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { compileModules } from "../src/compiler.js";
import { loadModules } from "../src/modules.js";
import { run } from "../src/vm.js";

const sourcesIn = (path) => readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
  const file = join(path, entry.name);
  if (entry.isDirectory()) return sourcesIn(file);
  return entry.isFile() && file.endsWith(".moss") ? [file] : [];
});

const normalize = (bytecode) => ({
  code: bytecode.code,
  lines: bytecode.lines,
  constants: bytecode.constants.map((value) => (value && typeof value === "object" && Array.isArray(value.code)
    ? { name: value.name, arity: value.arity, params: value.params, code: value.code, lines: value.lines }
    : value)),
});

const compiler = "selfhost/compile.moss";

const options = (argv) => ({
  output: [], argv, readFile: (path) => readFileSync(path, "utf8"), maxSteps: 500_000_000,
});

const runCompiler = (bytecode, file) => {
  const settings = options([file]);
  run(bytecode, settings);
  return JSON.parse(settings.output[0]);
};

const reference = (file) => {
  try {
    return { bytecode: normalize(compileModules(loadModules(resolve(file)))) };
  } catch (error) {
    return { error: error.message };
  }
};

test("the compiler compiles itself to a fixed point", () => {
  const stage0 = compileModules(loadModules(compiler));
  const stage1 = runCompiler(stage0, compiler);
  assert.equal(stage1.error, undefined, stage1.error);
  assert.deepEqual(normalize(stage1.bytecode), normalize(stage0));

  const stage2 = runCompiler(JSON.parse(JSON.stringify(stage1.bytecode)), compiler);
  assert.equal(stage2.error, undefined, stage2.error);
  assert.deepEqual(stage2.bytecode, stage1.bytecode);
});

test("the compiler built by itself compiles every program in the repo exactly as the reference does", () => {
  const stage0 = compileModules(loadModules(compiler));
  const stage1 = runCompiler(stage0, compiler).bytecode;
  const files = ["examples", "lib", "selfhost", "bench/moss", "test/fixtures"].flatMap(sourcesIn).map((file) => resolve(file)).sort();
  assert.ok(files.length >= 60);
  for (const file of files) {
    const mine = runCompiler(JSON.parse(JSON.stringify(stage1)), file);
    const actual = mine.error === undefined ? { bytecode: normalize(mine.bytecode) } : { error: mine.error };
    assert.deepEqual(actual, reference(file), file);
  }
});

test("a program compiled by the compiler built by itself runs to the same output", () => {
  const stage0 = compileModules(loadModules(compiler));
  const stage1 = runCompiler(stage0, compiler).bytecode;
  for (const file of ["examples/fizzbuzz.moss", "examples/results.moss", "examples/libraries.moss"]) {
    const mine = runCompiler(JSON.parse(JSON.stringify(stage1)), file);
    assert.equal(mine.error, undefined, mine.error);
    const settings = { output: [], maxSteps: 500_000_000 };
    run(JSON.parse(JSON.stringify(mine.bytecode)), settings);
    const theirs = { output: [], maxSteps: 500_000_000 };
    run(compileModules(loadModules(resolve(file))), theirs);
    assert.deepEqual(settings.output, theirs.output, file);
  }
});

test("the compiler built by itself refuses what the reference refuses, in the same words", () => {
  const stage0 = compileModules(loadModules(compiler));
  const stage1 = runCompiler(stage0, compiler).bytecode;
  for (const file of ["test/fixtures/checker/argument_type.moss", "test/fixtures/lexer/bad-character.moss"]) {
    const mine = runCompiler(JSON.parse(JSON.stringify(stage1)), file);
    assert.deepEqual({ error: mine.error }, reference(file), file);
  }
});
