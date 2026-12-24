import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "../src/parser.js";

const sourcesIn = (path) => readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
  const file = join(path, entry.name);
  if (entry.isDirectory()) return sourcesIn(file);
  return entry.isFile() && file.endsWith(".moss") ? [file] : [];
});

function trees(files) {
  const output = spawnSync(process.execPath, ["bin/moss.js", "selfhost/parse.moss", ...files], {
    encoding: "utf8", timeout: 20_000, maxBuffer: 16 * 1024 * 1024,
  });
  assert.equal(output.error, undefined);
  assert.equal(output.status, 0, output.stderr);
  return output.stdout.trim().split("\n").map((line) => JSON.parse(line));
}

function withSources(inputs, run) {
  const dir = mkdtempSync(join(tmpdir(), "moss-parser-"));
  try {
    const paths = inputs.map((source, index) => {
      const file = join(dir, `${index}.moss`);
      writeFileSync(file, source);
      return file;
    });
    run(trees(paths));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const roots = ["examples", "lib", "selfhost", "bench/moss"];
for (const folder of roots) {
  test(`the moss parser matches the reference AST for ${folder}`, () => {
    const files = sourcesIn(folder);
    assert.ok(files.length > 0);
    const reports = trees(files);
    assert.deepEqual(reports.map(({ file }) => file), files);
    for (const { file, ast, error } of reports) {
      assert.equal(error, undefined, file);
      assert.deepEqual(ast, parse(readFileSync(file, "utf8")), file);
    }
  });
}

test("grouping, postfix chains, right-associative assignment and function types match exactly", () => {
  const inputs = [
    "",
    'print a[1].b(4)?.c; let m = {}; m.a = x = y[0] = 1 + 2 * 3 - 4;',
    'let f: fn(list<number>, map<string>) -> result<number> = fn (x, y) { return ok(1); };',
    'if (a) if (b) print 1; else print 2; while (!a and b or c) { break; }',
    'module test; import "./one.moss" as one; use "./two.moss"; export let flag = true;',
    'let value = {"or": [nil, false], "else": fn () { return; }};',
  ];
  withSources(inputs, (reports) => {
    assert.equal(reports.length, inputs.length);
    reports.forEach(({ ast }, i) => assert.deepEqual(ast, parse(inputs[i])));
  });
});

test("malformed source returns the same parser errors and locations", () => {
  const inputs = [
    'let = 3;', 'print [1,];', 'if (true) { print 1;', 'import "./a.moss" as ;',
    'export print 1;', '(x + y) = 3;', 'print f(1;', 'let f: list<number = [];',
    'fn foo(x: number { return x; }', 'let x = {1: 2};', 'print;', 'return 1',
  ];
  withSources(inputs, (reports) => {
    assert.equal(reports.length, inputs.length);
    reports.forEach(({ error }, i) => {
      assert.ok(error, inputs[i]);
      assert.throws(() => parse(inputs[i]), (expected) => expected.message === error, inputs[i]);
    });
  });
});

const rust = "rust/target/release/moss-rs";
test("Rust runs the parser through a nested import and propagates a syntax error", { skip: !existsSync(rust) }, () => {
  const output = spawnSync(rust, ["test/fixtures/lexer/rust-parse.moss"], { encoding: "utf8" });
  assert.equal(output.status, 0, output.stderr);
  assert.deepEqual(output.stdout.trim().split("\n"), ["Let", "+", "*", "x", 'unexpected operator "]" at 1:10']);
});
