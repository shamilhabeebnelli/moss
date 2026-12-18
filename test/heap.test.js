import test from "node:test";
import assert from "node:assert/strict";
import { runSource } from "../src/moss.js";
import { Heap } from "../src/heap.js";

test("a loop that drops its lists stays small", () => {
  const source = `
let i = 0;
while (i < 20000) {
  let junk = [i, i, i, i];
  i = i + 1;
}
print(gc() < 40);
`;
  assert.equal(runSource(source), "true");
});

test("the collector runs on its own before the program asks", () => {
  const source = `
let i = 0;
while (i < 3000) {
  let junk = [i];
  i = i + 1;
}
print(heap_stats().collections > 0);
print(heap_stats().live < 100);
`;
  assert.equal(runSource(source, { heapThreshold: 50 }), "true\ntrue");
});

test("a closure keeps what it captured alive", () => {
  const source = `
fn make() {
  let big = [1, 2, 3];
  return fn() { return len(big); };
}
let keep = make();
gc();
print(keep());
`;
  assert.equal(runSource(source), "3");
});

test("a cycle with nothing outside it is collected", () => {
  const source = `
let before = 0;
{
  let m = {};
  m.self = m;
  m.name = "gone";
  before = heap_stats().live;
}
let after = gc();
print(before > 1);
print(after < before);
`;
  assert.equal(runSource(source), "true\ntrue");
});

test("live values survive collection", () => {
  const source = `
let keep = [1, 2, 3, 4];
let outer = [[5, 6], [7, 8]];
let table = {list: keep, inner: {deep: outer}};
gc();
gc();
print(len(keep));
print(keep[3]);
print(outer[1][0]);
print(table.inner.deep[0][1]);
`;
  assert.equal(runSource(source), "4\n4\n7\n6");
});

test("values held only in a scope that is still open survive", () => {
  const source = `
let total = 0;
{
  let held = [10, 20, 30];
  gc();
  total = held[2];
}
print(total);
`;
  assert.equal(runSource(source), "30");
});

test("sweeping really clears the storage of what it frees", () => {
  const heap = new Heap(10);
  const list = heap.track([1, 2, 3]);
  const map = heap.track(new Map([["a", 1]]));
  const kept = heap.track([9]);
  const stats = heap.collect([kept]);
  assert.equal(stats.freed, 2);
  assert.equal(list.length, 0);
  assert.equal(map.size, 0);
  assert.deepEqual(kept, [9]);
});

test("a pinned value is never swept", () => {
  const heap = new Heap(10);
  const handler = heap.pin([1, 2]);
  heap.collect([]);
  assert.deepEqual(handler, [1, 2]);
});

test("marking follows a map's keys and values", () => {
  const heap = new Heap(10);
  const inner = heap.track([1]);
  const table = heap.track(new Map([["inner", inner]]));
  heap.collect([table]);
  assert.deepEqual(inner, [1]);
});

test("collection during a program does not break deep recursion", () => {
  const source = `
fn walk(n: number) -> number {
  if (n == 0) {
    return 0;
  }
  let frame = [n, [n, n]];
  return frame[0] + walk(n - 1);
}
print(walk(200));
`;
  assert.equal(runSource(source, { heapThreshold: 20 }), "20100");
});

test("every shipped example still passes the checker", async () => {
  const { readdirSync } = await import("node:fs");
  const { loadModules } = await import("../src/modules.js");
  const { compileModules } = await import("../src/compiler.js");
  const files = readdirSync("examples").filter((name) => name.endsWith(".moss"));
  assert.ok(files.length >= 7);
  for (const name of files) {
    assert.doesNotThrow(() => compileModules(loadModules(`examples/${name}`)), `${name} does not compile`);
  }
});

test("the next collection waits for fresh allocations when the live set exceeds the starting threshold", () => {
  const heap = new Heap(4);
  const retained = heap.track([]);
  for (let index = 0; index < 12; index += 1) retained.push(heap.track([index]));
  assert.equal(heap.due(), true);
  assert.equal(heap.collect([retained]).live, 13);
  assert.equal(heap.due(), false);
  for (let index = 0; index < 13; index += 1) heap.track([index]);
  assert.equal(heap.due(), true);
  assert.equal(heap.collect([retained]).freed, 13);
  assert.equal(heap.collect([]).live, 0);
  assert.equal(heap.threshold, 4);
});
