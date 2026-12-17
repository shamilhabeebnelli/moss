import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const BINARY = "rust/target/release/moss-rs";
const built = existsSync(BINARY);

const run = (source) => {
  const path = "/tmp/moss-memory-check.moss";
  writeFileSync(path, source);
  return spawnSync(BINARY, [path], { encoding: "utf8" });
};

test("the rust engine has a collector", { skip: built ? false : "run cargo build --release in rust/" }, () => {
  const answer = run(`
let i = 0;
while (i < 50000) {
  let m = {};
  m.self = m;
  m.name = "gone";
  i = i + 1;
}
print(gc() < 40);
print(heap_stats().live < 40);
`);
  assert.equal(answer.stderr, "");
  assert.equal(answer.stdout.trim(), "true\ntrue");
});

test("what is still reachable survives a collection", { skip: built ? false : "no rust binary" }, () => {
  const answer = run(`
let kept = [];
let i = 0;
while (i < 1000) {
  push(kept, {index: i});
  i = i + 1;
}
gc();
print(len(kept));
print(kept[999].index);
`);
  assert.equal(answer.stdout.trim(), "1000\n999");
});
