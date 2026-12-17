#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { evaluate } from "../src/moss.js";
import { loadProgram, LoadError } from "../src/loader.js";
import { compile } from "../src/compiler.js";
import { run } from "../src/vm.js";
import { callFunction } from "../src/vm.js";
import { ParseError } from "../src/parser.js";
import { CheckError } from "../src/checker.js";
import { CompileError } from "../src/compiler.js";
import { RuntimeError } from "../src/vm.js";
import { LexError } from "../src/lexer.js";

const report = (error) => {
  if (error instanceof LexError || error instanceof ParseError || error instanceof CheckError
      || error instanceof CompileError || error instanceof RuntimeError || error instanceof LoadError) {
    console.error(`moss: ${error.message}`);
    return;
  }
  console.error(`moss: ${error.message}`);
};

const args = process.argv.slice(2);
const serve = args.includes("--serve");
const file = args.find((arg) => !arg.startsWith("--"));

const toValue = (value) => {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map(toValue);
  if (typeof value === "object") {
    const map = new Map();
    for (const [key, item] of Object.entries(value)) map.set(key, toValue(item));
    return map;
  }
  return value;
};

const startServers = (pending, output) => {
  for (const { port, handler } of pending) {
    const server = createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString("utf8");
      const url = new URL(request.url, `http://localhost:${port}`);
      const query = new Map();
      url.searchParams.forEach((value, key) => query.set(key, value));
      const headers = new Map(Object.entries(request.headers));
      const message = new Map([
        ["method", request.method],
        ["path", url.pathname],
        ["query", query],
        ["headers", headers],
        ["body", body],
      ]);
      try {
        const reply = callFunction(handler, [message], { output, host: { onServe() {} }, maxSteps: 20_000_000 });
        const status = reply instanceof Map && reply.has("status") ? Number(reply.get("status")) : 200;
        const text = reply instanceof Map && reply.has("body") ? String(reply.get("body")) : "";
        const type = reply instanceof Map && reply.has("type") ? String(reply.get("type")) : "text/html; charset=utf-8";
        const headers = { "content-type": type };
        if (reply instanceof Map && reply.has("location")) headers.location = String(reply.get("location"));
        response.writeHead(status, headers);
        response.end(text);
      } catch (error) {
        response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
        response.end(`moss: ${error.message}`);
      }
    });
    server.listen(port, () => console.log(`moss: listening on http://localhost:${port}`));
  }
};

if (file) {
  try {
    const pending = [];
    const output = [];
    const program = loadProgram(file);
    const bytecode = compile(program);
    const result = run(bytecode, { output, host: serve ? { onServe: (port, handler) => pending.push({ port, handler }) } : null,
                                   maxSteps: serve ? 200_000_000 : 5_000_000 });
    result.warnings = bytecode.warnings || [];
    for (const warning of result.warnings) console.error(`moss: warning: ${warning}`);
    if (result.output.length) console.log(result.output.join("\n"));
    if (serve) {
      if (!pending.length) {
        console.error("moss: this program never called serve(), so there is nothing to listen on");
        process.exit(1);
      }
      startServers(pending, output);
    }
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
      const result = evaluate(line);
      for (const warning of result.warnings) console.log(`warning: ${warning}`);
      if (result.output.length) console.log(result.output.join("\n"));
    } catch (error) {
      report(error);
    }
    lines.prompt();
  });
  lines.on("close", () => process.exit(0));
}
