import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile } from "../src/compiler.js";
import { run } from "../src/vm.js";
import { runSource } from "../src/moss.js";
import { parse } from "../src/parser.js";

const programs = [
  "examples/fizzbuzz.moss",
  "examples/memory.moss",
  "examples/primes.moss",
  "examples/server.moss",
  "examples/webapp.moss",
  "lib/check.moss",
  "lib/dates.moss",
  "lib/lists.moss",
  "lib/numbers.moss",
  "lib/result.moss",
  "lib/telegram.moss",
  "lib/text.moss",
  "lib/validate.moss",
  "lib/web.moss",
  "bench/moss/fib.moss",
  "bench/moss/list_push.moss",
  "bench/moss/map_build.moss",
  "bench/moss/string_build.moss",
  "bench/moss/sum_loop.moss",
];

const runnable = [
  "examples/fizzbuzz.moss",
  "examples/memory.moss",
  "examples/primes.moss",
  "bench/moss/fib.moss",
  "bench/moss/map_build.moss",
  "bench/moss/string_build.moss",
];

const normalized = (source) => {
  const body = [];
  for (const statement of parse(source).body) {
    if (statement.type === "Module") continue;
    if (statement.type === "Import") {
      body.push({
        type: "Let",
        name: statement.alias || "module",
        annotation: { type: "Type", name: "map", args: [{ type: "Type", name: "any", args: [], line: 0 }], line: 0 },
        value: { type: "Map", entries: [], line: 0 },
        line: 0,
      });
      continue;
    }
    if (statement.type === "Export") {
      body.push(statement.declaration);
      continue;
    }
    body.push(statement);
  }
  return { type: "Program", body };
};

const normalize = (bytecode) => ({
  code: bytecode.code,
  lines: bytecode.lines,
  constants: bytecode.constants.map((value) => (value && typeof value === "object" && Array.isArray(value.code)
    ? { name: value.name, arity: value.arity, params: value.params, code: value.code, lines: value.lines }
    : value)),
});

function compiled(files) {
  const output = spawnSync(process.execPath, ["bin/moss.js", "selfhost/compile.moss", ...files], {
    encoding: "utf8", timeout: 120_000, maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(output.error, undefined);
  assert.equal(output.status, 0, output.stderr);
  return output.stdout.trim().split("\n").map((line) => JSON.parse(line));
}

test("the moss compiler emits exactly the bytecode the reference compiler emits", () => {
  const found = compiled(programs);
  assert.deepEqual(found.map(({ file }) => file), programs);
  for (const report of found) {
    assert.equal(report.error, undefined, report.error);
    assert.deepEqual(normalize(report.bytecode), normalize(compile(normalized(readFileSync(report.file, "utf8")))), report.file);
  }
});

test("bytecode from moss runs on the virtual machine and prints what the reference prints", () => {
  const found = compiled(runnable);
  for (const report of found) {
    const source = readFileSync(report.file, "utf8");
    const mine = run(JSON.parse(JSON.stringify(report.bytecode)), { output: [], maxSteps: 500_000_000 }).output.join("\n");
    assert.equal(mine, runSource(source, { maxSteps: 500_000_000 }), report.file);
  }
});

const crafted = [
  'fn outer(a: number) -> number {\n  let step = fn (x) { return x * a; };\n  return step(2) + 1;\n}\nprint outer(3);',
  'let m = {"a": [1, 2]};\nm["b"] = [3];\nm.c = 4;\nprint m.c;\nprint m["a"][1];',
  'fn pick(r: result<number>) -> result<number> {\n  let n = r?;\n  return ok(n + 1);\n}\nprint unwrap(pick(ok(2)));\nprint is_err(pick(err("no")));',
  'let total = 0;\nfor (i in 0..5) {\n  if (i == 2) {\n    continue;\n  }\n  if (i == 4) {\n    break;\n  }\n  total = total + i;\n}\nprint total;',
  'let i = 0;\nwhile (true) {\n  i = i + 1;\n  if (i > 3) {\n    break;\n  }\n}\nprint i;',
  'let apply = fn (f, value) { return f(value); };\nprint apply(fn (x) { return x * x; }, 4);',
  'let a = 1 and 0 or 2;\nlet b = false or "x";\nprint a;\nprint b;',
  'fn first(xs: list<any>) -> any {\n  return xs[0];\n}\nprint first(["a", "b"]);',
];

test("crafted programs compile to the same bytecode as the reference", () => {
  const dir = mkdtempSync(join(tmpdir(), "moss-compiler-"));
  try {
    const files = crafted.map((source, index) => {
      const file = join(dir, `${index}.moss`);
      writeFileSync(file, source);
      return file;
    });
    const found = compiled(files);
    found.forEach((report, index) => {
      assert.equal(report.error, undefined, report.error);
      assert.deepEqual(normalize(report.bytecode), normalize(compile(crafted[index])), crafted[index]);
      const mine = run(JSON.parse(JSON.stringify(report.bytecode)), { output: [] }).output.join("\n");
      assert.equal(mine, runSource(crafted[index]), crafted[index]);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an import is refused with a reason instead of being miscompiled", () => {
  const dir = mkdtempSync(join(tmpdir(), "moss-compiler-import-"));
  try {
    const file = join(dir, "entry.moss");
    writeFileSync(file, 'import "./other.moss" as other;\nprint other.thing;\n');
    const [report] = compiled([file]);
    assert.equal(report.error, "cannot compile an import yet: linking is the JavaScript loader's job at line 1");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a program the checker refuses never reaches code generation", () => {
  const dir = mkdtempSync(join(tmpdir(), "moss-compiler-check-"));
  try {
    const file = join(dir, "bad.moss");
    writeFileSync(file, 'let x: number = "text";\nprint x;\n');
    const [report] = compiled([file]);
    assert.equal(report.error, "let x wants number and is given string at line 1");
    assert.equal(report.bytecode, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a syntax error comes back from the parser with the reference message", () => {
  const dir = mkdtempSync(join(tmpdir(), "moss-compiler-syntax-"));
  try {
    const source = "let = 3;\n";
    const file = join(dir, "broken.moss");
    writeFileSync(file, source);
    const [report] = compiled([file]);
    assert.throws(() => parse(source), (error) => error.message === report.error);
    assert.equal(report.bytecode, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
