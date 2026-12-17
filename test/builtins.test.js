import test from "node:test";
import assert from "node:assert/strict";
import { runSource } from "../src/moss.js";
import { CheckError } from "../src/checker.js";

test("json round trip keeps numbers, lists and maps", () => {
  const out = runSource('let m = json_parse("{\\"a\\": 1, \\"b\\": [true, null]}"); print(m.a); print(m.b[0]); print(m.b[1]);');
  assert.equal(out, "1\ntrue\nnil");
});

test("json_stringify writes compact json", () => {
  assert.equal(runSource('print(json_stringify({ok: true, n: 2}));'), '{"ok":true,"n":2}');
  assert.equal(runSource("print(json_stringify([1, 2]));"), "[1,2]");
});

test("bad json fails with a message", () => {
  assert.throws(() => runSource('json_parse("{oops}");'), /json_parse\(\) could not read that/);
});

test("number helpers", () => {
  assert.equal(runSource("print(floor(2.9)); print(ceil(2.1)); print(round(2.5)); print(abs(-4)); print(sqrt(9));"),
    "2\n3\n3\n4\n3");
  assert.equal(runSource("print(min(3, 5)); print(max(3, 5));"), "3\n5");
});

test("string helpers", () => {
  assert.equal(runSource('print(trim("  a  ")); print(contains("moss", "os")); print(replace("a-b-c", "-", "+"));'),
    "a\ntrue\na+b+c");
  assert.equal(runSource('print(slice("abcdef", 1, 3));'), "bc");
});

test("list helpers", () => {
  assert.equal(runSource("print(sum([1, 2, 3])); print(sort([3, 1, 2])); print(reverse([1, 2, 3]));"),
    "6\n[1, 2, 3]\n[3, 2, 1]");
  assert.equal(runSource('print(join(sort(["b", "a"]), ","));'), "a,b");
});

test("the checker catches a builtin given the wrong type, with the line", () => {
  assert.throws(() => runSource("let x = 1;\nsum(x);"), (error) => {
    assert.ok(error instanceof CheckError);
    assert.match(error.message, /wants list<number>/);
    assert.equal(error.line, 2);
    return true;
  });
});

test("a builtin still fails at runtime when the value only shows up late", () => {
  assert.throws(() => runSource("fn f(v) { return sum(v); }\nprint(f(3));"), (error) => {
    assert.match(error.message, /sum\(\) needs a list/);
    return true;
  });
});
