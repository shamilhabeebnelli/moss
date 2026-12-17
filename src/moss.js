import { compile } from "./compiler.js";
import { run, formatValue, RuntimeError } from "./vm.js";

export { RuntimeError, formatValue };

export function evaluate(source, options = {}) {
  const bytecode = compile(source);
  const result = run(bytecode, options);
  return { output: result.output, bytecode };
}

export function runSource(source, options = {}) {
  return evaluate(source, options).output.join("\n");
}
