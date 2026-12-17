import test from "node:test";
import assert from "node:assert/strict";
import { WorkerPool, poolSize } from "../src/server.js";

const request = (path, query = new Map()) => new Map([
  ["method", "GET"],
  ["path", path],
  ["query", query],
  ["headers", new Map()],
  ["body", ""],
]);

const open = async (size) => {
  const pool = new WorkerPool({ file: "test/fixtures/pool.moss", size });
  await pool.start();
  return pool;
};

test("a slow request does not hold up the next one", async () => {
  const pool = await open(2);
  try {
    const started = Date.now();
    const slow = pool.dispatch(8199, request("/slow"));
    const fast = pool.dispatch(8199, request("/fast"));
    const fastReply = await fast;
    const fastTime = Date.now() - started;
    const slowReply = await slow;
    const slowTime = Date.now() - started;
    assert.equal(fastReply.body, "fast");
    assert.equal(slowReply.body, "slow");
    assert.ok(fastTime < 150, `the fast request waited ${fastTime}ms`);
    assert.ok(slowTime >= 240, `the slow request finished in ${slowTime}ms`);
  } finally {
    await pool.close();
  }
});

test("one worker serves in order, so the queue is real", async () => {
  const pool = await open(1);
  try {
    const started = Date.now();
    const slow = pool.dispatch(8199, request("/slow"));
    const fast = pool.dispatch(8199, request("/fast"));
    await fast;
    const fastTime = Date.now() - started;
    await slow;
    assert.ok(fastTime >= 240, `with one worker the fast request waited ${fastTime}ms`);
  } finally {
    await pool.close();
  }
});

test("many requests at once all come back correct", async () => {
  const pool = await open(4);
  try {
    const jobs = [];
    for (let index = 0; index < 40; index += 1) {
      jobs.push(pool.dispatch(8199, request("/number", new Map([["n", String(index)]]))));
    }
    const replies = await Promise.all(jobs);
    replies.forEach((reply, index) => assert.equal(reply.body, `number ${index}`));
  } finally {
    await pool.close();
  }
});

test("an error inside a handler comes back as an error, not a hang", async () => {
  const pool = new WorkerPool({ file: "test/fixtures/broken.moss", size: 1 });
  await pool.start();
  try {
    const reply = await pool.dispatch(8200, request("/"));
    assert.equal(reply.body, "fine");
    await assert.rejects(() => pool.dispatch(8200, request("/boom")), /num\(\) cannot read/);
  } finally {
    await pool.close();
  }
});

test("the pool size is sane", () => {
  assert.equal(poolSize(3), 3);
  assert.ok(poolSize(null) >= 2);
  assert.equal(poolSize(500), 32);
});
