import test from "node:test";
import assert from "node:assert/strict";
import { compile } from "../src/compiler.js";
import { runSource } from "../src/moss.js";
import { CheckError } from "../src/checker.js";

const checkSource = (source) => compile(source);

test("an annotated parameter rejects the wrong argument type", () => {
  assert.throws(() => checkSource('fn add(a: number, b: number) -> number { return a + b; }\nadd("x", 1);'), (error) => {
    assert.ok(error instanceof CheckError);
    assert.match(error.message, /argument 1 of add wants number and is given string/);
    assert.equal(error.line, 2);
    return true;
  });
});

test("an annotated variable rejects the wrong initializer", () => {
  assert.throws(() => checkSource('let count: number = "three";'), (error) => {
    assert.ok(error instanceof CheckError);
    assert.match(error.message, /let count wants number and is given string/);
    return true;
  });
});

test("an annotated return type is enforced", () => {
  assert.throws(() => checkSource('fn name() -> string { return 42; }'), (error) => {
    assert.ok(error instanceof CheckError);
    assert.match(error.message, /return wants string and is given number/);
    return true;
  });
});

test("types are inferred when nothing is annotated", () => {
  assert.equal(runSource("fn twice(n) { return n * 2; }\nprint(twice(3));"), "6");
  assert.equal(runSource('fn label(n) { return "n=" + str(n); }\nprint(label(2));'), "n=2");
});

test("inference flows into an annotated binding", () => {
  assert.equal(runSource("fn twice(n) { return n * 2; }\nlet total: number = twice(4);\nprint(total);"), "8");
});

test("any is an explicit escape hatch", () => {
  assert.equal(runSource('let anything: any = 1;\nlet text: string = anything;\nprint(text);'), "1");
});

test("list element types are checked", () => {
  assert.throws(() => checkSource('let numbers: list<number> = [1, "two"];'), (error) => {
    assert.ok(error instanceof CheckError);
    assert.match(error.message, /item 2 of let numbers wants number and is given string/);
    return true;
  });
  assert.equal(runSource("let numbers: list<number> = [1, 2];\nprint(sum(numbers));"), "3");
});

test("map value types are checked on member assignment", () => {
  assert.throws(() => checkSource('let m: map<string> = {a: "x"};\nm.a = 1;'), (error) => {
    assert.ok(error instanceof CheckError);
    assert.match(error.message, /\.a wants string and is given number/);
    return true;
  });
});

test("a function type can be written and checked", () => {
  assert.equal(runSource("let double: fn(number) -> number = fn(n: number) -> number { return n * 2; };\nprint(double(21));"), "42");
  assert.throws(() => checkSource("let f: fn(number) -> number = fn(n: string) -> number { return 1; };"),
    (error) => {
      assert.ok(error instanceof CheckError);
      assert.match(error.message, /let f wants fn\(number\) -> number/);
      return true;
    });
});

test("unannotated code stays dynamic and is not rejected", () => {
  assert.equal(runSource('fn join_them(a, b) { return a + b; }\nprint(join_them("x", 1));'), "x1");
});

test("comparisons of mismatched types are refused", () => {
  assert.throws(() => checkSource('let a = 1;\nlet b = "2";\nprint(a < b);'), (error) => {
    assert.ok(error instanceof CheckError);
    assert.match(error.message, /cannot compare number and string/);
    assert.equal(error.line, 3);
    return true;
  });
});

test("arithmetic on a string is refused before running", () => {
  assert.throws(() => checkSource('let s = "x";\nprint(s - 1);'), /- needs numbers and is given string/);
});

test("every shipped library passes its own type check", async () => {
  const { loadModules } = await import("../src/modules.js");
  const { compileModules } = await import("../src/compiler.js");
  const { readdirSync } = await import("node:fs");
  const { join } = await import("node:path");
  const directory = join(process.cwd(), "lib");
  for (const name of readdirSync(directory)) {
    if (!name.endsWith(".moss")) continue;
    assert.doesNotThrow(() => compileModules(loadModules(join(directory, name))), name);
  }
});
