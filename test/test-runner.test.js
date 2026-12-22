import test from "node:test";
import assert from "node:assert/strict";
import { runTests, findTestFiles } from "../src/test-runner.js";
import { loadModules } from "../src/modules.js";
import { compileModules } from "../src/compiler.js";
import { run } from "../src/vm.js";

test("a passing file reports every case as passed", () => {
  const summary = runTests(["test/fixtures/passing_test.moss"]);
  assert.equal(summary.passed, 2);
  assert.equal(summary.failed, 0);
  assert.deepEqual(summary.reports[0].cases.map((item) => item.name), ["addition still works", "a list compares by value"]);
});

test("a failing case reports the values it saw", () => {
  const summary = runTests(["test/fixtures/failing_test.moss"]);
  assert.equal(summary.passed, 0);
  assert.equal(summary.failed, 1);
  assert.match(summary.reports[0].cases[0].message, /expected 5, got 4/);
});

test("a failing case does not stop the cases after it", () => {
  const summary = runTests(["test/fixtures/failing_test.moss", "test/fixtures/passing_test.moss"]);
  assert.equal(summary.failed, 1);
  assert.equal(summary.passed, 2);
});

test("a test case can use files and compression like a normal run", () => {
  const summary = runTests(["test/fixtures/file_test.moss"]);
  assert.equal(summary.passed, 2);
  assert.equal(summary.failed, 0);
});

test("a file with no cases is reported as empty rather than passing silently", () => {
  const summary = runTests(["test/fixtures/no_cases_test.moss"]);
  assert.equal(summary.reports[0].cases.length, 0);
  assert.equal(summary.passed, 0);
});

test("test files are found by suffix, wherever they sit", () => {
  const found = findTestFiles("test/fixtures");
  assert.ok(found.includes("test/fixtures/passing_test.moss"));
  assert.ok(found.includes("test/fixtures/failing_test.moss"));
});

test("test() outside moss test says so instead of doing nothing", () => {
  const bytecode = compileModules(loadModules("test/fixtures/passing_test.moss"));
  assert.throws(() => run(bytecode, { output: [], onOutput: () => {} }), /only runs under moss test/);
});
