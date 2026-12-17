import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "../src/parser.js";
import { lint } from "../src/lint.js";

const check = (source) => lint(parse(source)).map((warning) => `${warning.rule}:${warning.line}`);

test("an unused variable is named with its line", () => {
  const warnings = lint(parse("let spare = 1;\n"));
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].rule, "unused");
  assert.match(warnings[0].message, /spare is never used/);
  assert.equal(warnings[0].line, 1);
});

test("a variable that is read is left alone", () => {
  assert.deepEqual(check("let used = 1;\nprint used;\n"), []);
});

test("a variable that is only assigned counts as used", () => {
  assert.deepEqual(check("let count = 0;\ncount = count + 1;\nprint count;\n"), []);
});

test("a name starting with an underscore is never reported", () => {
  assert.deepEqual(check("let _ignored = 1;\n"), []);
});

test("a loop variable that the body ignores is left alone", () => {
  assert.deepEqual(check("for (i in 0..3) {\n  print \"x\";\n}\n"), []);
});

test("a parameter that the body ignores is left alone", () => {
  assert.deepEqual(check("fn handler(req: any) {\n  return 1;\n}\nprint handler(1);\n"), []);
});

test("shadowing an outer name is reported on the inner line", () => {
  const warnings = lint(parse("let value = 1;\nfn inner(value: number) {\n  return value;\n}\nprint inner(value);\n"));
  const shadow = warnings.filter((warning) => warning.rule === "shadow");
  assert.equal(shadow.length, 1);
  assert.equal(shadow[0].line, 2);
  assert.match(shadow[0].message, /hides the let/);
});

test("code after a return is reported as unreachable", () => {
  const warnings = lint(parse("fn done() {\n  return 1;\n  print \"never\";\n}\nprint done();\n"));
  const unreachable = warnings.filter((warning) => warning.rule === "unreachable");
  assert.equal(unreachable.length, 1);
  assert.equal(unreachable[0].line, 3);
  assert.match(unreachable[0].message, /can never run/);
});

test("two declarations of the same name in one block are reported", () => {
  const warnings = lint(parse("let twice = 1;\nlet twice = 2;\nprint twice;\n"));
  const duplicate = warnings.filter((warning) => warning.rule === "duplicate");
  assert.equal(duplicate.length, 1);
  assert.equal(duplicate[0].line, 2);
});

test("a closure using an outer variable keeps it used", () => {
  assert.deepEqual(check("let base = 10;\nlet add = fn (n: number) -> number {\n  return n + base;\n};\nprint add(1);\n"), []);
});

test("the language's own libraries have nothing to complain about beyond a dropped demo row", () => {
  const files = ["lib/text.moss", "lib/lists.moss", "lib/numbers.moss", "lib/validate.moss", "lib/result.moss"];
  for (const file of files) {
    const warnings = lint(parse(readFileSync(file, "utf8")));
    assert.deepEqual(warnings.map((warning) => `${file}:${warning.line}:${warning.rule}`), [], file);
  }
});
