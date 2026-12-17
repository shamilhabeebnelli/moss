import test from "node:test";
import assert from "node:assert/strict";
import { parse, ParseError } from "../src/parser.js";

test("a let with a binary expression parses with the right precedence", () => {
  const program = parse("let x = 1 + 2 * 3;");
  const value = program.body[0].value;
  assert.equal(value.type, "Binary");
  assert.equal(value.operator, "+");
  assert.equal(value.right.operator, "*");
});

test("functions, calls and returns", () => {
  const program = parse("fn add(a, b) { return a + b; } print(add(1, 2));");
  assert.equal(program.body[0].type, "Function");
  assert.deepEqual(program.body[0].params, ["a", "b"]);
  assert.equal(program.body[1].type, "Print");
  assert.equal(program.body[1].value.type, "Call");
});

test("if, else, while and for", () => {
  const program = parse('if (x > 1) { print("a"); } else { print("b"); } while (x > 0) { x = x - 1; } for (i in 0..3) { print(i); }');
  assert.deepEqual(program.body.map((node) => node.type), ["If", "While", "For"]);
  assert.equal(program.body[2].end.type, "Literal");
});

test("lists, maps, member and index access", () => {
  const program = parse('let a = [1, 2, 3]; let m = {name: "moss", size: 2}; m.size = a[1];');
  assert.equal(program.body[0].value.type, "List");
  assert.equal(program.body[1].value.type, "Map");
  assert.equal(program.body[2].type, "Expression");
  assert.equal(program.body[2].expression.type, "MemberAssign");
});

test("assignment is right associative", () => {
  const program = parse("a = b = 3;");
  assert.equal(program.body[0].expression.type, "Assign");
  assert.equal(program.body[0].expression.value.type, "Assign");
});

test("a missing semicolon names the line and column", () => {
  assert.throws(() => parse("let x = 1\nlet y = 2;"), (error) => {
    assert.ok(error instanceof ParseError);
    assert.equal(error.line, 2);
    return true;
  });
});

test("unclosed blocks and parens fail clearly", () => {
  assert.throws(() => parse("fn f() { print(1);"), /expected }/);
  assert.throws(() => parse("print((1 + 2);"), /expected \)/);
});
