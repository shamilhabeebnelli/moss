import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compileModules } from "../src/compiler.js";
import { loadModules } from "../src/modules.js";
import { run } from "../src/vm.js";
import { runSource } from "../src/moss.js";
import { parse } from "../src/parser.js";

const sourcesIn = (path) => readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
  const file = join(path, entry.name);
  if (entry.isDirectory()) return sourcesIn(file);
  return entry.isFile() && file.endsWith(".moss") ? [file] : [];
});

const normalize = (bytecode) => ({
  code: bytecode.code,
  lines: bytecode.lines,
  constants: bytecode.constants.map((value) => (value && typeof value === "object" && Array.isArray(value.code)
    ? { name: value.name, arity: value.arity, params: value.params, code: value.code, lines: value.lines }
    : value)),
});

function compiled(files) {
  const output = spawnSync(process.execPath, ["bin/moss.js", "selfhost/compile.moss", ...files], {
    encoding: "utf8", timeout: 120_000, maxBuffer: 256 * 1024 * 1024,
  });
  assert.equal(output.error, undefined);
  assert.equal(output.status, 0, output.stderr);
  return output.stdout.trim().split("\n").map((line) => JSON.parse(line));
}

const reference = (file) => {
  try {
    return normalize(compileModules(loadModules(resolve(file))));
  } catch (error) {
    return { error: error.message };
  }
};

test("the compiler in moss links and compiles every source in the repo exactly as the loader does", () => {
  const files = ["examples", "lib", "selfhost", "bench/moss", "test/fixtures"].flatMap(sourcesIn).map((file) => resolve(file)).sort();
  assert.ok(files.length >= 60);
  const found = compiled(files);
  assert.deepEqual(found.map(({ file }) => file), files);
  for (const report of found) {
    const expected = reference(report.file);
    const actual = report.error === undefined ? normalize(report.bytecode) : { error: report.error };
    assert.deepEqual(actual, expected, report.file);
  }
});

const runnable = [
  "examples/fizzbuzz.moss",
  "examples/memory.moss",
  "examples/primes.moss",
  "examples/results.moss",
  "examples/libraries.moss",
  "examples/libraries2.moss",
  "bench/moss/fib.moss",
  "bench/moss/map_build.moss",
  "bench/moss/string_build.moss",
];

test("bytecode from moss runs on the virtual machine and prints what the reference prints", () => {
  const found = compiled(runnable);
  for (const report of found) {
    assert.equal(report.error, undefined, report.error);
    const mine = run(JSON.parse(JSON.stringify(report.bytecode)), { output: [], maxSteps: 500_000_000 }).output.join("\n");
    const theirs = run(compileModules(loadModules(resolve(report.file))), { output: [], maxSteps: 500_000_000 }).output.join("\n");
    assert.equal(mine, theirs, report.file);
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

test("crafted programs compile to the same bytecode and run to the same output", () => {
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
      assert.deepEqual(normalize(report.bytecode), reference(report.file), crafted[index]);
      const mine = run(JSON.parse(JSON.stringify(report.bytecode)), { output: [] }).output.join("\n");
      assert.equal(mine, runSource(crafted[index]), crafted[index]);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function moduleCase(name, sources) {
  const dir = mkdtempSync(join(tmpdir(), `moss-modules-${name}-`));
  for (const [file, source] of Object.entries(sources)) {
    const path = join(dir, file);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, source);
  }
  return dir;
}

test("a circular import, a duplicate module name and a private member fail with the loader's own words", () => {
  const cases = [
    {
      name: "circular",
      entry: "a.moss",
      sources: {
        "a.moss": 'module a;\nimport "./b.moss" as b;\nexport let x = 1;\nprint b.y;\n',
        "b.moss": 'module b;\nimport "./a.moss" as a;\nexport let y = 2;\nprint a.x;\n',
      },
    },
    {
      name: "duplicate",
      entry: "entry.moss",
      sources: {
        "entry.moss": 'module entry;\nimport "./one.moss" as one;\nimport "./two.moss" as two;\nprint one.x;\n',
        "one.moss": 'module same;\nexport let x = 1;\n',
        "two.moss": 'module same;\nexport let y = 2;\n',
      },
    },
    {
      name: "private",
      entry: "entry.moss",
      sources: {
        "entry.moss": 'module entry;\nimport "./lib.moss" as lib;\nprint lib.hidden;\n',
        "lib.moss": 'module lib;\nlet hidden = 1;\nexport let shown = 2;\n',
      },
    },
  ];
  for (const item of cases) {
    const dir = moduleCase(item.name, item.sources);
    try {
      const entry = join(dir, item.entry);
      const [report] = compiled([entry]);
      const expected = reference(entry);
      assert.ok(expected.error, item.name);
      assert.equal(report.error, expected.error, item.name);
      assert.equal(report.bytecode, undefined, item.name);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("a package import is refused with a reason, and a module that exports nothing still links", () => {
  const dir = moduleCase("packages", {
    "entry.moss": 'module entry;\nimport "./quiet.moss" as quiet;\nprint 1;\n',
    "quiet.moss": "module quiet;\nlet value = 1;\nprint value;\n",
    "wanted.moss": 'module entry;\nimport "pkg:thing" as thing;\nprint thing.x;\n',
  });
  try {
    const quiet = join(dir, "entry.moss");
    const [linked] = compiled([quiet]);
    assert.equal(linked.error, undefined, linked.error);
    assert.deepEqual(normalize(linked.bytecode), reference(quiet));

    const wanted = join(dir, "wanted.moss");
    const [refused] = compiled([wanted]);
    assert.equal(refused.error, "cannot load a package import yet: pkg:thing at line 2");
    assert.equal(refused.bytecode, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a program the checker refuses never reaches code generation", () => {
  const dir = moduleCase("checker", { "bad.moss": 'let x: number = "text";\nprint x;\n' });
  try {
    const [report] = compiled([join(dir, "bad.moss")]);
    assert.equal(report.error, "let x wants number and is given string at line 1");
    assert.equal(report.bytecode, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a syntax error comes back from the parser with the reference message", () => {
  const source = "let = 3;\n";
  const dir = moduleCase("syntax", { "broken.moss": source });
  try {
    const [report] = compiled([join(dir, "broken.moss")]);
    assert.throws(() => parse(source), (error) => error.message === report.error);
    assert.equal(report.bytecode, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
