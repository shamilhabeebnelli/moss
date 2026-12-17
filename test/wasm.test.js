import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { runSource } from "../src/moss.js";

const BINARY = "rust/target/wasm32-unknown-unknown/release/moss.wasm";
const built = existsSync(BINARY);

const load = async () => {
  const bytes = readFileSync(BINARY);
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return instance.exports;
};

const runInWasm = (exports, source) => {
  const encoded = new TextEncoder().encode(source);
  const pointer = exports.moss_alloc(encoded.length);
  new Uint8Array(exports.memory.buffer, pointer, encoded.length).set(encoded);
  const result = exports.moss_run(pointer, encoded.length);
  const view = new Uint8Array(exports.memory.buffer, result);
  const end = view.indexOf(0);
  const text = new TextDecoder().decode(view.subarray(0, end < 0 ? undefined : end));
  const [status, payload] = text.split("\u0001");
  if (status === "err") throw new Error(payload);
  return payload;
};

const programs = [
  "let total = 0;\nfor (i in 1..100) { total = total + i; }\nprint(total);",
  "fn fib(n) { if (n < 2) { return n; } return fib(n - 1) + fib(n - 2); }\nprint(fib(15));",
  "let rows = [];\nfor (n in 1..4) { push(rows, {n: n, square: n * n}); }\nprint(rows);",
  'fn safe(top: number, bottom: number) -> result<number> {\n  if (bottom == 0) { return err("no"); }\n  return ok(top / bottom);\n}\nprint(unwrap(safe(9, 2)));\nprint(error_of(safe(1, 0)));',
];

test("the rust engine builds for the browser", { skip: built ? false : "cargo build --release --target wasm32-unknown-unknown --lib in rust/" }, () => {
  assert.ok(built);
});

test("the wasm engine prints what the reference engine prints", { skip: built ? false : "no wasm build" }, async () => {
  const exports = await load();
  for (const source of programs) {
    assert.equal(runInWasm(exports, source), runSource(source), source);
  }
});

test("the wasm engine refuses what the checker refuses", { skip: built ? false : "no wasm build" }, async () => {
  const exports = await load();
  assert.throws(() => runInWasm(exports, 'fn f(a: number) -> number { return "x"; }\nprint(f(1));'), /returns number and gives back string/);
});
