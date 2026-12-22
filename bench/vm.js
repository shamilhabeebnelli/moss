import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { cpus } from "node:os";
import { performance } from "node:perf_hooks";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = resolve(process.env.MOSS_ROOT || ".");
const runs = Number(process.env.BENCH_RUNS || 5);
if (!Number.isInteger(runs) || runs < 1) throw new Error("BENCH_RUNS must be a positive integer");
const load = (file) => import(pathToFileURL(join(root, file)).href);
const { compileModules } = await load("src/compiler.js");
const { loadModules } = await load("src/modules.js");
const { run } = await load("src/vm.js");
const corpus = readFileSync(new URL("corpus.txt", import.meta.url), "utf8").trim().split("\n");
const runnable = new Set([
  "bench/moss/fib.moss", "bench/moss/list_push.moss", "bench/moss/map_build.moss",
  "bench/moss/string_build.moss", "bench/moss/sum_loop.moss", "examples/fizzbuzz.moss",
  "examples/libraries.moss", "examples/libraries2.moss", "examples/memory.moss",
  "examples/primes.moss", "examples/results.moss", "examples/zip_bytes.moss",
]);
const selected = process.argv.slice(2).filter((arg) => arg !== "--suite");
for (const file of selected) assert.ok(corpus.includes(file), `not in benchmark corpus: ${file}`);
process.chdir(root);

function measure(work) {
  const started = performance.now();
  const result = work();
  return { ms: performance.now() - started, result };
}

function repeat(work) {
  const first = work();
  const samples = [];
  for (let i = 0; i < runs; i += 1) {
    const { ms, result } = measure(work);
    samples.push(ms);
    assert.deepEqual(result, first);
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return { medianMs: sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2, samples, result: first };
}

const compile = (file) => compileModules(loadModules(resolve(file)));
const cases = [];
for (const file of selected.length ? selected : corpus) {
  const compileTime = repeat(() => {
    try {
      compile(file);
      return "ok";
    } catch (error) {
      return `${error.name}: ${error.message}`;
    }
  });
  const row = { file, compile: compileTime };
  if (runnable.has(file)) {
    assert.equal(compileTime.result, "ok", file);
    const bytecode = compile(file);
    row.run = repeat(() => run(bytecode, { maxSteps: 500_000_000 }).output);
  }
  cases.push(row);
}

const revision = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" });
assert.equal(revision.status, 0, revision.stderr);
const result = { revision: revision.stdout.trim(), node: process.version, cpu: cpus()[0]?.model, runs, cases };
if (process.argv.includes("--suite")) {
  const files = readdirSync("test").filter((file) => file.endsWith(".test.js")).sort().map((file) => join("test", file));
  const { ms, result: suite } = measure(() => spawnSync(process.execPath, ["--test", ...files], { encoding: "utf8", timeout: 120_000 }));
  assert.equal(suite.status, 0, suite.error?.message || suite.stdout + suite.stderr);
  result.suite = { wallMs: ms, summary: suite.stdout.split("\n").filter((line) => /^# (tests|pass|fail|skipped) /.test(line)) };
}
console.log(JSON.stringify(result, null, 2));
