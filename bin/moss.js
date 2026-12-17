#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { evaluate } from "../src/moss.js";
import { ParseError } from "../src/parser.js";
import { CompileError } from "../src/compiler.js";
import { RuntimeError } from "../src/vm.js";
import { LexError } from "../src/lexer.js";
import { CheckError } from "../src/checker.js";

const report = (error) => {
  if (error instanceof LexError || error instanceof ParseError || error instanceof CheckError || error instanceof CompileError || error instanceof RuntimeError) {
    console.error(`moss: ${error.message}`);
    return;
  }
  console.error(`moss: ${error.message}`);
};

const file = process.argv[2];
if (file) {
  try {
    const result = evaluate(readFileSync(file, "utf8"));
    for (const warning of result.warnings) console.error(`moss: warning: ${warning}`);
    if (result.output.length) console.log(result.output.join("\n"));
  } catch (error) {
    report(error);
    process.exit(1);
  }
} else {
  const lines = createInterface({ input: process.stdin, output: process.stdout, prompt: "moss> " });
  lines.prompt();
  lines.on("line", (line) => {
    if (line.trim() === "exit" || line.trim() === "quit") {
      lines.close();
      return;
    }
    if (!line.trim()) {
      lines.prompt();
      return;
    }
    try {
      const output = evaluate(line).output;
      if (output.length) console.log(output.join("\n"));
    } catch (error) {
      report(error);
    }
    lines.prompt();
  });
  lines.on("close", () => process.exit(0));
}
