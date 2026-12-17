import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadModules } from "../src/modules.js";
import { compileModules } from "../src/compiler.js";
import { run } from "../src/vm.js";

const runFile = (path) => run(compileModules(loadModules(path))).output;

test("numbers library formats and clamps", () => {
  const path = join(process.cwd(), "test", "fixtures", "numbers_check.moss");
  assert.deepEqual(runFile(path), ["1,234,567", "-1,234", "3.14", "33.3", "5", "0"]);
});

test("dates library converts epoch seconds to a date and time", () => {
  const path = join(process.cwd(), "test", "fixtures", "dates_check.moss");
  assert.deepEqual(runFile(path), ["1970-01-01", "00:00", "Thursday", "2025-12-17", "15:00", "Wednesday"]);
});

test("validation library spots bad input", () => {
  const path = join(process.cwd(), "test", "fixtures", "validate_check.moss");
  assert.deepEqual(runFile(path), ["true", "false", "true", "false", "name is required", "1"]);
});

test("check library counts passes and reports failures", () => {
  const path = join(process.cwd(), "test", "fixtures", "check_check.moss");
  assert.deepEqual(runFile(path), ["2 passed", "1 failed: one is two: got 1, wanted 2"]);
});
