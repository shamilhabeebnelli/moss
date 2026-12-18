import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { runSource } from "../src/moss.js";

const host = { readFile: (path) => readFileSync(path, "utf8") };

test("read_file gives back the text of a file", () => {
  const output = runSource('let text = read_file("examples/fizzbuzz.moss");\nprint(contains(text, "FizzBuzz"));', host);
  assert.equal(output, "true");
});

test("read_file on a path that is not there names the file and the line", () => {
  assert.throws(() => runSource('print(read_file("nope/not-here.moss"));', host), /cannot read nope\/not-here.moss.*at line 1/);
});

test("read_file refuses something that is not a path, before it runs", () => {
  assert.throws(() => runSource("print(read_file(12));"), /argument 1 of read_file wants string and is given number at line 1/);
});

test("args hands the program what came after the file name", () => {
  const answer = spawnSync(process.execPath, ["bin/moss.js", "test/fixtures/args.moss", "one", "two"], { encoding: "utf8" });
  assert.equal(answer.stdout.trim(), "2\none\ntwo");
});

test("args is empty when nothing was passed", () => {
  const answer = spawnSync(process.execPath, ["bin/moss.js", "test/fixtures/args.moss"], { encoding: "utf8" });
  assert.equal(answer.stdout.trim(), "0");
});


test("an embedded program has no ambient file access or process arguments", () => {
  assert.throws(() => runSource('print read_file("examples/fizzbuzz.moss");'), /needs a host with file access/);
  assert.equal(runSource("print len(args());"), "0");
  assert.equal(runSource("print args()[0];", { argv: ["explicit"] }), "explicit");
});
