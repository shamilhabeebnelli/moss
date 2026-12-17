import test from "node:test";
import assert from "node:assert/strict";
import { loadModules } from "../src/modules.js";
import { compileModules } from "../src/compiler.js";
import { traceSteps, profileLines } from "../src/trace.js";

const load = (file) => compileModules(loadModules(file));

test("a trace stops at the limit and says so", () => {
  const trace = traceSteps(load("examples/fizzbuzz.moss"), { limit: 5 });
  assert.equal(trace.steps.length, 5);
  assert.equal(trace.stopped, true);
});

test("a short program finishes before the limit", () => {
  const trace = traceSteps(load("test/fixtures/trace_target.moss"), { limit: 10000 });
  assert.equal(trace.stopped, false);
  assert.ok(trace.steps.length > 0);
});

test("every step carries a line and an instruction", () => {
  const trace = traceSteps(load("test/fixtures/trace_target.moss"), { limit: 40 });
  for (const step of trace.steps) {
    assert.equal(typeof step.line, "number");
    assert.equal(typeof step.op, "string");
  }
});

test("the trace of a loop visits the loop line more than once", () => {
  const trace = traceSteps(load("test/fixtures/trace_target.moss"), { limit: 2000 });
  const body = trace.steps.filter((step) => step.line === 3).length;
  assert.ok(body > 1);
});

test("a profile counts every step and names the hottest line", () => {
  const profile = profileLines(load("test/fixtures/trace_target.moss"));
  assert.ok(profile.total > 0);
  assert.ok(profile.lines.length > 0);
  assert.equal(profile.lines[0].count, Math.max(...profile.lines.map((entry) => entry.count)));
  assert.equal(profile.lines.length + (profile.unattributed > 0 ? 1 : 0) <= profile.total, true);
});
