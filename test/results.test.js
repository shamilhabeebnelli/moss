import test from "node:test";
import assert from "node:assert/strict";
import { runSource } from "../src/moss.js";
import { compile } from "../src/compiler.js";
import { CheckError } from "../src/checker.js";

const SOURCE = `
fn parse_age(text: string) -> result<number> {
  if (len(text) == 0) {
    return err("age is required");
  }
  if (not is_number_text_builtin(text)) {
    return err("age must be a number");
  }
  return ok(num(text));
}

fn is_number_text_builtin(text: string) -> boolean {
  for (character in split(text, "")) {
    if (not contains("0123456789", character)) {
      return false;
    }
  }
  return len(text) > 0;
}

fn adult_age(text: string) -> result<number> {
  let age = parse_age(text)?;
  if (age < 18) {
    return err("too young");
  }
  return ok(age);
}
`;

test("ok and err carry a value or a message", () => {
  assert.equal(runSource(`${SOURCE}\nprint(unwrap(parse_age("24")));`), "24");
  assert.equal(runSource(`${SOURCE}\nprint(error_of(parse_age("")));`), "age is required");
  assert.equal(runSource(`${SOURCE}\nprint(is_ok(parse_age("24")));`), "true");
  assert.equal(runSource(`${SOURCE}\nprint(is_err(parse_age("x")));`), "true");
});

test("? returns the error from the calling function", () => {
  assert.equal(runSource(`${SOURCE}\nprint(is_err(adult_age("12")));`), "true");
  assert.equal(runSource(`${SOURCE}\nprint(error_of(adult_age("12")));`), "too young");
  assert.equal(runSource(`${SOURCE}\nprint(unwrap(adult_age("30")));`), "30");
});

test("? carries the inner error through two levels", () => {
  assert.equal(runSource(`${SOURCE}\nprint(error_of(adult_age("nope")));`), "age must be a number");
});

test("parse_number gives an error instead of stopping", () => {
  assert.equal(runSource('print(unwrap(parse_number("42")));'), "42");
  assert.equal(runSource('print(error_of(parse_number("old")));'), '"old" is not a number');
  assert.equal(runSource('print(error_of(parse_number("")));'), "there is no number here");
  assert.equal(runSource('print(error_of(parse_number([1])));'), "cannot read a list as a number");
  assert.equal(runSource('print(unwrap_or(parse_number("no"), 7));'), "7");
});

test("unwrap on an error stops the program with the message", () => {
  assert.throws(() => runSource(`${SOURCE}\nprint(unwrap(parse_age("")));`), /unwrap\(\) on an error: age is required/);
});

test("unwrap_or falls back without stopping", () => {
  assert.equal(runSource(`${SOURCE}\nprint(unwrap_or(parse_age(""), 0));`), "0");
});

test("? outside a function that returns a result is refused", () => {
  assert.throws(() => compile(`
fn parse_age(text: string) -> result<number> { return ok(1); }
fn plain() -> number {
  let age = parse_age("1")?;
  return age;
}
`), (error) => {
    assert.ok(error instanceof CheckError);
    assert.match(error.message, /\? needs a function that returns a result/);
    return true;
  });
});

test("? on something that is not a result is refused", () => {
  assert.throws(() => compile(`
fn f() -> result<number> {
  let n = 3?;
  return ok(n);
}
`), (error) => {
    assert.ok(error instanceof CheckError);
    assert.match(error.message, /\? needs a result and is given number/);
    return true;
  });
});

test("a typed function that never returns is refused", () => {
  assert.throws(() => compile('fn f() -> number { print(1); }'), (error) => {
    assert.ok(error instanceof CheckError);
    assert.match(error.message, /says it returns number but never returns/);
    return true;
  });
});

test("a result type is checked like any other", () => {
  assert.throws(() => compile('fn f() -> result<number> { return ok("x"); }'), /wants result<number> and is given result<string>/);
});
