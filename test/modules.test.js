import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadProgram, LoadError } from "../src/loader.js";
import { compile } from "../src/compiler.js";
import { run } from "../src/vm.js";

const workspace = () => {
  const directory = mkdtempSync(join(tmpdir(), "moss-modules-"));
  mkdirSync(join(directory, "lib"));
  return directory;
};

const runFile = (path) => {
  const bytecode = compile(loadProgram(path));
  return run(bytecode).output;
};

test("use pulls a library in", () => {
  const directory = workspace();
  writeFileSync(join(directory, "lib", "greet.moss"), 'fn greet(name) { return "hello " + name; }');
  writeFileSync(join(directory, "main.moss"), 'use "lib/greet.moss";\nprint(greet("moss"));');
  assert.deepEqual(runFile(join(directory, "main.moss")), ["hello moss"]);
});

test("a library used twice is only included once", () => {
  const directory = workspace();
  writeFileSync(join(directory, "lib", "counter.moss"), "let shared = 0;\nfn bump() { shared = shared + 1; return shared; }");
  writeFileSync(join(directory, "a.moss"), 'use "lib/counter.moss";\nbump();');
  writeFileSync(join(directory, "main.moss"), 'use "lib/counter.moss";\nuse "a.moss";\nprint(bump());');
  assert.deepEqual(runFile(join(directory, "main.moss")), ["2"]);
});

test("nested use resolves relative to the file that asked for it", () => {
  const directory = workspace();
  mkdirSync(join(directory, "lib", "inner"));
  writeFileSync(join(directory, "lib", "inner", "maths.moss"), "fn double(n) { return n * 2; }");
  writeFileSync(join(directory, "lib", "outer.moss"), 'use "inner/maths.moss";\nfn quad(n) { return double(double(n)); }');
  writeFileSync(join(directory, "main.moss"), 'use "lib/outer.moss";\nprint(quad(3));');
  assert.deepEqual(runFile(join(directory, "main.moss")), ["12"]);
});

test("a missing library fails with the line that asked for it", () => {
  const directory = workspace();
  writeFileSync(join(directory, "main.moss"), '\nuse "lib/nope.moss";');
  assert.throws(() => loadProgram(join(directory, "main.moss")), (error) => {
    assert.ok(error instanceof LoadError);
    assert.equal(error.line, 2);
    return true;
  });
});

test("the playground says use is not available there", () => {
  assert.throws(() => compile('use "lib/x.moss";\nprint(1);'), /playground has no files to read/);
});

test("the shipped libraries work", () => {
  const path = join(process.cwd(), "examples", "libraries.moss");
  assert.deepEqual(runFile(path), ["The Quick Brown Fox", "3", "[3, 1, 2]", "9", "------------"]);
});
