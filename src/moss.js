import { compile } from "./compiler.js";
import { run, formatValue, RuntimeError } from "./vm.js";
import { CheckError } from "./checker.js";

export { RuntimeError, formatValue, CheckError };

export function evaluate(source, options = {}) {
  const bytecode = compile(source);
  const result = run(bytecode, options);
  return { output: result.output, bytecode, warnings: bytecode.warnings || [] };
}

export function runSource(source, options = {}) {
  return evaluate(source, options).output.join("\n");
}
