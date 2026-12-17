import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadProgram } from "../src/loader.js";
import { compile } from "../src/compiler.js";
import { run } from "../src/vm.js";

const runFile = (path, options = {}) => {
  const bytecode = compile(loadProgram(path));
  return run(bytecode, options).output;
};

test("the router library dispatches by method and path", () => {
  const path = join(process.cwd(), "test", "fixtures", "router_check.moss");
  const output = runFile(path);
  assert.deepEqual(output, ["home", "hello moss", "{\"ok\":true}", "not found"]);
});
