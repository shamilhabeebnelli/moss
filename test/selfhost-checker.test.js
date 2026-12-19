import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "../src/parser.js";
import { check } from "../src/checker.js";
import { compileModules } from "../src/compiler.js";
import { loadModules } from "../src/modules.js";

const sourcesIn = (path) => readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
  const file = join(path, entry.name);
  if (entry.isDirectory()) return sourcesIn(file);
  return entry.isFile() && file.endsWith(".moss") ? [file] : [];
});

const normalize = (program) => {
  const body = [];
  for (const statement of program.body) {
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

const reference = (source) => {
  try {
    const { warnings } = check(normalize(parse(source)));
    return { warnings };
  } catch (error) {
    return { error: error.message };
  }
};

function reports(files) {
  const output = spawnSync(process.execPath, ["bin/moss.js", "selfhost/check.moss", ...files], {
    encoding: "utf8", timeout: 120_000, maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(output.error, undefined);
  assert.equal(output.status, 0, output.stderr);
  return output.stdout.trim().split("\n").map((line) => JSON.parse(line));
}

const outcomeOf = (report) => (report.error === undefined ? { warnings: report.warnings } : { error: report.error });

test("the moss checker matches the reference checker across every source in the repo", () => {
  const files = ["examples", "lib", "selfhost", "bench/moss", "test/fixtures"].flatMap(sourcesIn).sort();
  assert.ok(files.length >= 60);
  const found = reports(files);
  assert.deepEqual(found.map(({ file }) => file), files);
  for (const report of found) {
    assert.deepEqual(outcomeOf(report), reference(readFileSync(report.file, "utf8")), report.file);
  }
});

const crafted = [
  'fn add(a: number, b: number) -> number { return a + b; }\nadd("x", 1);',
  'let m: map<string> = {a: "x"};\nm.a = 1;',
  'let xs: list<number> = [1, 2];\nprint(sum(xs));',
  'fn f() -> result<number> { let n = ok(2)?; return ok(n + 1); }',
  'fn f() -> result<number> { return ok("x"); }',
  'let f: fn(number) -> number = fn (x) { return x * 2; };\nprint(f("a"));',
  'let f = fn (x) { return x; };\nlet g: number = f(1);',
  'for (x in [1, 2]) { print x; }',
  'for (i in 0..3) { print i; }',
  'if (true) { let a = 1; }\nprint a;',
  'fn f() { print 1; }\nf();',
  'fn f() -> number { print 1; }',
  'x = 1;',
  'let a = 1;\na = "s";',
  'let a: any = 1;\na = "s";',
  'let s: string = 1;',
  'print 1 + "a";',
  'print [1] + [2];',
  'print 1 < "a";',
  'print -"a";',
  'print 1 * "a";',
  'let m = {};\nm.a = 1;\nm.b = "x";\nprint m.a;',
  'let r = ok(1);\nprint unwrap(r);',
  'fn f(a: number) -> number { return a; }\nf(1, 2);',
  'return 1;',
  'use "./x.moss";',
  'fn f(x: number) -> number { if (x > 0) { return 1; } return 0; }',
  'let f: fn(number) -> number = fn (x: string) { return 1; };',
  'print len(1, 2);',
  'let x: list<number> = [];',
  'let x: map<string> = {};',
  'fn f() -> nil { return; }',
  'let n: number = nil;',
  'print 1 == "a";',
  'let x = 1;\n{\n  let x = "s";\n  print x;\n}\nprint x + 1;',
  'fn f(x) { return x + 1; }\nprint f("a");',
  'let f = fn (x: number) -> number { return x; };\nprint f("s");',
  'fn f(a: number) -> number { return a; }\nlet g: fn(number) -> number = f;\nprint g(1);',
  'let xs: list<number> = [1, "two"];',
  'fn f() -> string { return 42; }',
  'print(1 + 2 * 3 - 4);',
  'fn f(r: result<number>) -> number { return unwrap(r); }\nprint f(err("x"));',
  'fn f() -> result<any> { let n = parse_number("3")?; return ok(n * 2); }',
  'fn f() -> number { let n = parse_number("3")?; return 0; }',
  'let m: map<number> = {a: 1};\nm["b"] = 2;\nm["c"] = "s";',
  'fn f(x: list<number>) -> number { return x[0]; }\nprint f(["s"]);',
  'let t = {"a": 1};\nprint t.b;',
];

test("the moss checker agrees with the reference on inference, results and every error it can raise", () => {
  const dir = mkdtempSync(join(tmpdir(), "moss-checker-"));
  try {
    const files = crafted.map((source, index) => {
      const file = join(dir, `${index}.moss`);
      writeFileSync(file, source);
      return file;
    });
    const found = reports(files);
    assert.equal(found.length, crafted.length);
    found.forEach((report, index) => {
      assert.deepEqual(outcomeOf(report), reference(crafted[index]), crafted[index]);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const moduleSources = [
  'module m;\nimport "./a.moss" as a;\nprint a.thing;',
  'import "./a.moss" as a;\na.thing = 1;',
  'import "./a.moss" as a;\nlet n: number = a.thing;\nprint n;',
];

test("an import is a map of any, exactly as the module loader binds it", () => {
  const dir = mkdtempSync(join(tmpdir(), "moss-checker-modules-"));
  try {
    const files = moduleSources.map((source, index) => {
      const file = join(dir, `entry-${index}.moss`);
      writeFileSync(file, source);
      writeFileSync(join(dir, "a.moss"), 'module a;\nexport let thing = 1;\n');
      return file;
    });
    const found = reports(files);
    found.forEach((report, index) => {
      assert.equal(report.error, undefined, report.error);
      assert.doesNotThrow(() => compileModules(loadModules(files[index])), moduleSources[index]);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the checker fixtures report the same messages as the reference", () => {
  const expected = {
    "argument_type.moss": "argument 1 of f wants number and is given string at line 4",
    "arity.moss": "f takes 0 argument(s) and is given 1 at line 4",
    "let_type.moss": "let x wants number and is given string at line 1",
    "list_items.moss": "item 2 of let xs wants number and is given string at line 1",
    "return_type.moss": "this function's return wants number and is given string at line 2",
    "try_outside.moss": "? needs a function that returns a result, and this one returns number at line 2",
    "undefined_name.moss": "undefined name nope at line 1",
  };
  const files = Object.keys(expected).map((name) => join("test/fixtures/checker", name));
  const found = reports(files);
  found.forEach((report, index) => {
    assert.equal(report.error, expected[Object.keys(expected)[index]], report.file);
  });
});
