import test from "node:test";
import assert from "node:assert/strict";
import { tokenize, LexError } from "../src/lexer.js";

const kinds = (source) => tokenize(source).map((token) => `${token.type}:${token.value}`);

test("numbers, names and keywords", () => {
  assert.deepEqual(kinds("let x = 42;"), ["keyword:let", "name:x", "operator:=", "number:42", "operator:;", "eof:null"]);
  assert.deepEqual(kinds("3.5 0.25 7"), ["number:3.5", "number:0.25", "number:7", "eof:null"]);
});

test("strings keep their contents and escapes", () => {
  const [first] = tokenize('"hello world"');
  assert.equal(first.value, "hello world");
  const [second] = tokenize('"line\\nbreak \\"quoted\\""');
  assert.equal(second.value, 'line\nbreak "quoted"');
});

test("two character operators win over one", () => {
  assert.deepEqual(kinds("== != <= >= && || .."), [
    "operator:==", "operator:!=", "operator:<=", "operator:>=", "operator:&&", "operator:||", "operator:..", "eof:null",
  ]);
});

test("comments and newlines are skipped but lines are counted", () => {
  const tokens = tokenize("// a comment\nlet x = 1; // trailing\n");
  assert.equal(tokens[0].line, 2);
  assert.equal(tokens[0].value, "let");
  assert.equal(tokens[1].column, 5);
});

test("bad input fails with a line and column", () => {
  assert.throws(() => tokenize("let x = @;"), (error) => {
    assert.ok(error instanceof LexError);
    assert.equal(error.line, 1);
    assert.equal(error.column, 9);
    return true;
  });
  assert.throws(() => tokenize('let s = "open;'), /unterminated string/);
});
