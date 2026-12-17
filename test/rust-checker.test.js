import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { loadModules } from "../src/modules.js";
import { compileModules } from "../src/compiler.js";
import { CheckError } from "../src/checker.js";

const BINARY = "rust/target/release/moss-rs";
const built = existsSync(BINARY);
const cases = () => readdirSync("test/fixtures/checker").map((name) => `test/fixtures/checker/${name}`);

test("the rust engine has a checker", { skip: built ? false : "run cargo build --release in rust/" }, () => {
  assert.ok(built);
});

test("the rust checker refuses what the reference checker refuses", { skip: built ? false : "no rust binary" }, () => {
  const files = cases();
  assert.ok(files.length >= 7);
  for (const file of files) {
    assert.throws(() => compileModules(loadModules(file)), CheckError, `${file} passed the reference checker`);
    const answer = spawnSync(BINARY, [file], { encoding: "utf8" });
    assert.notEqual(answer.status, 0, `${file} ran on the rust engine`);
    assert.match(answer.stderr, /moss-rs: .+ at line \d+/, `${file} gave no reason with a line`);
  }
});

test("the rust checker names the same mistakes", { skip: built ? false : "no rust binary" }, () => {
  const expected = new Map([
    ["return_type.moss", /returns number and gives back string/],
    ["argument_type.moss", /argument 1 wants number and is given string/],
    ["let_type.moss", /x wants number and is given string/],
    ["undefined_name.moss", /undefined name nope/],
    ["arity.moss", /takes 0 argument\(s\) and is given 1/],
    ["try_outside.moss", /\? needs a function that returns a result/],
    ["list_items.moss", /item 2 of let xs wants number and is given string/],
  ]);
  for (const [name, pattern] of expected) {
    const answer = spawnSync(BINARY, [`test/fixtures/checker/${name}`], { encoding: "utf8" });
    assert.match(answer.stderr, pattern, `${name} did not say why`);
    assert.match(answer.stderr, /at line \d+/, `${name} gave no line`);
  }
});
