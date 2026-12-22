#!/usr/bin/env node
import { appendFileSync, readFileSync, writeFileSync, statSync, readdirSync } from "node:fs";
import { deflateRawSync, deflateSync, inflateRawSync, inflateSync } from "node:zlib";
import { join } from "node:path";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { evaluate } from "../src/moss.js";
import { format } from "../src/format.js";
import { findTestFiles, runTests } from "../src/test-runner.js";
import { traceSteps, profileLines } from "../src/trace.js";
import { lint } from "../src/lint.js";
import { parse } from "../src/parser.js";
import { loadProgram, LoadError } from "../src/loader.js";
import { loadModules, ModuleError } from "../src/modules.js";
import { getDependencies, readManifest, writeManifest, PackageError, MANIFEST } from "../src/packages.js";
import { compile, compileModules } from "../src/compiler.js";
import { run } from "../src/vm.js";
import { WorkerPool, poolSize } from "../src/server.js";
import { requestSync } from "../src/http.js";
import { ParseError } from "../src/parser.js";
import { CheckError } from "../src/checker.js";
import { CompileError } from "../src/compiler.js";
import { RuntimeError } from "../src/vm.js";
import { LexError } from "../src/lexer.js";

const report = (error) => {
  if (error instanceof LexError || error instanceof ParseError || error instanceof CheckError
      || error instanceof CompileError || error instanceof RuntimeError || error instanceof LoadError
      || error instanceof ModuleError) {
    console.error(`moss: ${error.message}`);
    return;
  }
  console.error(`moss: ${error.message}`);
};

const findMossFiles = (directory, found = []) => {
  for (const entry of readdirSync(directory)) {
    if (entry === "node_modules" || entry === "moss_modules" || entry === ".git") continue;
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) findMossFiles(path, found);
    else if (path.endsWith(".moss")) found.push(path);
  }
  return found.sort();
};

const args = process.argv.slice(2);
const serve = args.includes("--serve");
const workersFlag = args.find((arg) => arg.startsWith("--workers="));
const workers = workersFlag ? workersFlag.split("=")[1] : args.includes("--workers") ? args[args.indexOf("--workers") + 1] : null;
const command = ["get", "init", "fmt", "check", "test", "trace", "lint"].includes(args[0]) ? args[0] : null;
const workersAt = args.indexOf("--workers");
const fileAt = args.findIndex((arg, index) => !arg.startsWith("--") && arg !== command && (workersAt < 0 || index !== workersAt + 1));
const file = args[fileAt];

if (command === "get") {
  try {
    const { results } = await getDependencies(".", { log: (line) => console.log(`moss: ${line}`) });
    for (const entry of results) console.log(`moss: ${entry.name}@${entry.ref} into ${entry.path} (${entry.files} files)`);
    if (!results.length) console.log("moss: nothing to fetch");
    process.exit(0);
  } catch (error) {
    console.error(`moss: ${error.message}`);
    process.exit(1);
  }
}

if (command === "init") {
  const name = args[1] || "app";
  try {
    await readManifest(".");
    console.error("moss: a manifest already exists here");
    process.exit(1);
  } catch {
    writeManifest({ name, version: "0.1.0", dependencies: {} });
    console.log(`moss: wrote moss.manifest.moss for ${name}`);
    process.exit(0);
  }
}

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

const startServers = async (pending, file, output) => {
  const pool = new WorkerPool({ file, size: poolSize(workers) });
  await pool.start();
  for (const { port } of pending) {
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
        const reply = await pool.dispatch(port, message);
        const outgoing = { "content-type": reply.type };
        if (reply.location) outgoing.location = reply.location;
        response.writeHead(reply.status, outgoing);
        response.end(reply.body);
      } catch (error) {
        response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
        response.end(`moss: ${error.message}`);
      }
    });
    server.listen(port, () => console.log(`moss: listening on http://localhost:${port} with ${pool.size} worker(s)`));
  }
};

if (command === "fmt") {
  const files = args.slice(1).filter((arg) => !arg.startsWith("--"));
  const check = args.includes("--check");
  const stdout = args.includes("--stdout");
  if (!files.length) {
    console.error("moss: usage: moss fmt [--check] [--stdout] <file.moss>...");
    process.exit(2);
  }
  let changed = 0;
  let failed = 0;
  for (const name of files) {
    try {
      const source = readFileSync(name, "utf8");
      const formatted = format(source);
      if (stdout) {
        process.stdout.write(formatted);
        continue;
      }
      if (formatted === source) continue;
      if (check) {
        console.error(`moss: ${name} is not formatted`);
        failed += 1;
        continue;
      }
      writeFileSync(name, formatted);
      changed += 1;
      console.log(`moss: formatted ${name}`);
    } catch (error) {
      report(error);
      failed += 1;
    }
  }
  if (check && failed === 0) console.log(`moss: ${files.length} file(s) already formatted`);
  process.exit(failed > 0 ? 1 : 0);
}

if (command === "check") {
  const target = args.slice(1).find((arg) => !arg.startsWith("--"));
  if (!target) {
    console.error("moss: usage: moss check <file.moss>");
    process.exit(2);
  }
  try {
    const bytecode = compileModules(loadModules(target));
    for (const warning of bytecode.warnings || []) console.error(`moss: warning: ${warning}`);
    console.log(`moss: ${target} checks clean`);
    process.exit(0);
  } catch (error) {
    report(error);
    process.exit(1);
  }
}

if (command === "test") {
  const targets = args.slice(1).filter((arg) => !arg.startsWith("--"));
  const files = targets.length
    ? targets.flatMap((target) => {
        try {
          return statSync(target).isDirectory() ? findTestFiles(target) : [target];
        } catch {
          return [target];
        }
      })
    : findTestFiles(".");
  if (!files.length) {
    console.error(`moss: no ${"*_test.moss"} files found`);
    process.exit(2);
  }
  let summary;
  try {
    summary = runTests(files, {});
  } catch (error) {
    report(error);
    process.exit(1);
  }
  for (const file of summary.reports) {
    console.log(`${file.file}`);
    for (const item of file.cases) {
      if (item.passed) console.log(`  ok   ${item.name}`);
      else console.log(`  fail ${item.name}: ${item.message}`);
    }
    if (file.cases.length === 0) console.log("  (no test() cases in this file)");
  }
  console.log(`${summary.passed} passed, ${summary.failed} failed`);
  process.exit(summary.failed > 0 ? 1 : 0);
}

if (command === "trace") {
  const target = args.slice(1).find((arg) => !arg.startsWith("--") && arg.endsWith(".moss"));
  if (!target) {
    console.error("moss: usage: moss trace [--steps N] [--profile] [--top N] <file.moss>");
    process.exit(2);
  }
  const flag = (name, fallback) => {
    const found = args.find((arg) => arg.startsWith(`--${name}=`));
    if (found) return Number(found.split("=")[1]);
    const at = args.indexOf(`--${name}`);
    if (at !== -1 && args[at + 1] && !args[at + 1].startsWith("--")) return Number(args[at + 1]);
    return fallback;
  };
  try {
    const bytecode = compileModules(loadModules(target));
    if (args.includes("--profile")) {
      const profile = profileLines(bytecode);
      const top = flag("top", 10);
      console.log(`moss: ${profile.total} steps across ${profile.lines.length} lines, ${profile.unattributed} not tied to a line`);
      for (const entry of profile.lines.slice(0, top)) {
        console.log(`  ${String(entry.count).padStart(8)}  line ${entry.line}`);
      }
      process.exit(0);
    }
    const limit = flag("steps", 200);
    const trace = traceSteps(bytecode, { limit });
    for (const [index, step] of trace.steps.entries()) {
      console.log(`${String(index + 1).padStart(5)}  line ${String(step.line).padStart(4)}  ${step.op}`);
    }
    console.log(trace.stopped
      ? `moss: stopped after ${limit} steps, the program has more to run`
      : `moss: the program finished in ${trace.steps.length} steps`);
    process.exit(0);
  } catch (error) {
    report(error);
    process.exit(1);
  }
}

if (command === "lint") {
  const targets = args.slice(1).filter((arg) => !arg.startsWith("--"));
  const strict = args.includes("--strict");
  const files = targets.flatMap((target) => {
    try {
      return statSync(target).isDirectory() ? findMossFiles(target) : [target];
    } catch {
      return [target];
    }
  });
  if (!files.length) {
    console.error("moss: usage: moss lint [--strict] <file.moss|directory>...");
    process.exit(2);
  }
  let total = 0;
  for (const name of files) {
    let warnings;
    try {
      warnings = lint(parse(readFileSync(name, "utf8")));
    } catch (error) {
      report(error);
      process.exit(1);
    }
    for (const warning of warnings) {
      console.log(`${name} ${warning.toString()}`);
      total += 1;
    }
  }
  if (total === 0) {
    console.log(`moss: ${files.length} file(s) have nothing to complain about`);
    process.exit(0);
  }
  console.log(`moss: ${total} warning(s)`);
  process.exit(strict ? 1 : 0);
}

if (file) {
  try {
    const pending = [];
    const output = [];
    const bytecode = compileModules(loadModules(file));
    const result = run(bytecode, { output, http: requestSync, env: (name) => process.env[name],
                                   readFile: (path) => readFileSync(path, "utf8"), argv: args.slice(fileAt + 1),
                                   writeFile: (path, text) => writeFileSync(path, text),
                                   appendFile: (path, text) => appendFileSync(path, text),
                                   readBytes: (path) => new Uint8Array(readFileSync(path)),
                                   writeBytes: (path, data) => writeFileSync(path, data),
                                   appendBytes: (path, data) => appendFileSync(path, data),
                                   inflate: (data) => {
                                     try {
                                       return new Uint8Array(inflateSync(data));
                                     } catch {
                                       return new Uint8Array(inflateRawSync(data));
                                     }
                                   },
                                   deflate: (data) => new Uint8Array(deflateSync(data)),
                                   deflateRaw: (data) => new Uint8Array(deflateRawSync(data)),
                                   onOutput: (line) => console.log(line),
                                   host: serve ? { onServe: (port, handler) => pending.push({ port, handler }) } : null,
                                   maxSteps: 500_000_000 });
    result.warnings = bytecode.warnings || [];
    for (const warning of result.warnings) console.error(`moss: warning: ${warning}`);

    if (serve) {
      if (!pending.length) {
        console.error("moss: this program never called serve(), so there is nothing to listen on");
        process.exit(1);
      }
      await startServers(pending, file, output);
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
  
    } catch (error) {
      report(error);
    }
    lines.prompt();
  });
  lines.on("close", () => process.exit(0));
}
