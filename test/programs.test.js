import test from "node:test";
import assert from "node:assert/strict";
import { runSource, evaluate } from "../src/moss.js";
import { ParseError } from "../src/parser.js";
import { RuntimeError } from "../src/vm.js";
import { LexError } from "../src/lexer.js";
import { CheckError } from "../src/checker.js";

const programs = [
  ["arithmetic", "print(2 + 3 * 4); print(10 % 3); print(2 * (3 + 4));", "14\n1\n14"],
  ["strings", 'print("moss" + " " + "lang"); print(len("hello")); print(upper("abc"));', "moss lang\n5\nABC"],
  ["booleans", "print(1 < 2); print(2 == 2); print(not false); print(true and false);", "true\ntrue\ntrue\nfalse"],
  ["let and assign", "let x = 1; x = x + 4; print(x);", "5"],
  ["if else", 'let n = 7; if (n % 2 == 0) { print("even"); } else { print("odd"); }', "odd"],
  ["while loop", "let i = 0; let total = 0; while (i < 5) { total = total + i; i = i + 1; } print(total);", "10"],
  ["for range", "let total = 0; for (i in 1..5) { total = total + i; } print(total);", "10"],
  ["for list", 'let names = ["a", "b", "c"]; let out = ""; for (name in names) { out = out + name; } print(out);', "abc"],
  ["functions", "fn add(a, b) { return a + b; } fn twice(n) { return n * 2; } print(add(twice(3), 4));", "10"],
  ["recursion", "fn fib(n) { if (n < 2) { return n; } return fib(n - 1) + fib(n - 2); } print(fib(10));", "55"],
  ["closures", "fn counter() { let n = 0; return fn() { n = n + 1; return n; }; } let c = counter(); c(); c(); print(c());", "3"],
  ["lists", "let items = [3, 1, 2]; push(items, 4); print(items); print(len(items)); print(items[0]);", "[3, 1, 2, 4]\n4\n3"],
  ["list assign", "let items = [1, 2, 3]; items[1] = 9; print(items);", "[1, 9, 3]"],
  ["maps", 'let m = {name: "moss", version: 1}; m.version = m.version + 1; print(m.name); print(m.version); print(keys(m));', "moss\n2\n[name, version]"],
  ["strings split join", 'let parts = split("a,b,c", ","); print(len(parts)); print(join(parts, "-"));', "3\na-b-c"],
  ["nested calls", "fn square(n) { return n * n; } fn sumSquares(a, b) { return square(a) + square(b); } print(sumSquares(3, 4));", "25"],
  ["argument order", 'fn digit() -> number { return 3; } fn digits(a: number, b: number, c: number) -> number { return a * 100 + b * 10 + c; } print(1000 + digits(1, digits(0, 0, 2), digit())); print(join(["left", "right"], ":"));', "1123\nleft:right"],
  ["break and continue", "let total = 0; for (i in 0..10) { if (i == 5) { break; } if (i % 2 == 0) { continue; } total = total + i; } print(total);", "4"],
  ["nil and type", 'print(type(nil)); print(type(1)); print(type("s")); print(type([1])); print(type({a: 1}));', "nil\nnumber\nstring\nlist\nmap"],
  ["shadowing", "let x = 1; { let x = 2; print(x); } print(x);", "2\n1"],
  ["early return", "fn sign(n) { if (n > 0) { return 1; } if (n < 0) { return -1; } return 0; } print(sign(-4));", "-1"],
];

for (const [name, source, expected] of programs) {
  test(`program: ${name}`, () => {
    assert.equal(runSource(source), expected);
  });
}

test("adding a number and nil is refused before running, with the line", () => {
  assert.throws(() => runSource("let x = 1;\nlet y = x + nil;\n"), (error) => {
    assert.ok(error instanceof CheckError);
    assert.match(error.message, /cannot add number and nil/);
    assert.equal(error.line, 2);
    return true;
  });
});

test("a runtime error names the line when the value only arrives late", () => {
  assert.throws(() => runSource("fn add(a, b) { return a + b; }\nadd(1, nil);"), (error) => {
    assert.ok(error instanceof RuntimeError);
    assert.equal(error.line, 1);
    return true;
  });
});

test("an undefined name is caught before the program runs", () => {
  assert.throws(() => runSource('print("first");\nprint(missing);'), (error) => {
    assert.ok(error instanceof CheckError);
    assert.equal(error.line, 2);
    return true;
  });
});

test("the wrong number of arguments is caught before the program runs", () => {
  assert.throws(() => runSource("fn add(a, b) { return a + b; }\nadd(1);"), (error) => {
    assert.ok(error instanceof CheckError);
    assert.equal(error.line, 2);
    return true;
  });
});

test("return outside a function is refused", () => {
  assert.throws(() => runSource("return 1;"), CheckError);
});

test("a function that never returns a value warns instead of failing", () => {
  const result = evaluate("fn noop() { print(1); } noop();");
  assert.equal(result.output.join(""), "1");
  assert.match(result.warnings[0], /never returns a value/);
});

test("a parse error names the line", () => {
  assert.throws(() => runSource("let x = ;\n"), (error) => {
    assert.ok(error instanceof ParseError);
    assert.equal(error.line, 1);
    return true;
  });
});

test("a bad character is a lexer error", () => {
  assert.throws(() => runSource("let x = @;"), LexError);
});

test("calling a number fails with the line", () => {
  assert.throws(() => runSource("let f = 3;\nf();"), /cannot call a number/);
});
