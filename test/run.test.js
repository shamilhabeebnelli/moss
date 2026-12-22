import test from "node:test";
import assert from "node:assert/strict";
import { runSource } from "../src/moss.js";
import { fileHost } from "../src/host.js";

const host = fileHost([]);
const run = (source) => runSource(source, { runProgram: host.runProgram });

test("a program runs and its output comes back as bytes", () => {
  const out = run('let answer = unwrap(run(["printf", "hello"], 5000)); print(answer.status); print(unwrap(bytes_text(answer.stdout)));');
  assert.equal(out, "0\nhello");
});

test("a non zero exit is data, not a failure", () => {
  const out = run('let answer = unwrap(run(["sh", "-c", "echo out; echo bad 1>&2; exit 3"], 5000)); print(answer.status); print(answer.timed_out); print(trim(unwrap(bytes_text(answer.stderr))));');
  assert.equal(out, "3\nfalse\nbad");
});

test("a program that runs too long is stopped and says so", () => {
  const out = run('let answer = unwrap(run(["sh", "-c", "sleep 5"], 200)); print(answer.status); print(answer.timed_out);');
  assert.equal(out, "-1\ntrue");
});

test("a program that is not there is an error value", () => {
  const out = run('let answer = run(["/nowhere/at/all"], 1000); print(is_err(answer)); print(contains(error_of(answer), "no program"));');
  assert.equal(out, "true\ntrue");
});

test("the checker wants a list of words and a time limit", () => {
  assert.throws(() => run('run("echo", 10);'), /wants list<string>/);
  assert.throws(() => run('run(["echo"], "soon");'), /wants number/);
  assert.throws(() => run('run([], 10);'), /needs a program/);
});
