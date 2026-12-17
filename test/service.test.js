import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";

const PORT = 8260;
const BASE = `http://127.0.0.1:${PORT}`;
let server = null;

before(async () => {
  server = spawn(process.execPath, ["bin/moss.js", "--serve", "examples/service.moss", "--workers", "1"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the example service did not start")), 10000);
    server.stdout.on("data", (chunk) => {
      if (String(chunk).includes("listening on")) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
});

after(() => {
  if (server) server.kill();
});

test("the front page lists the notes as html", async () => {
  const answer = await fetch(`${BASE}/`);
  assert.equal(answer.status, 200);
  const body = await answer.text();
  assert.match(body, /<h1>notes<\/h1>/);
  assert.match(body, /note\(s\)/);
});

test("a note can be created and comes back as json with 201", async () => {
  const answer = await fetch(`${BASE}/notes`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "buy milk" }),
  });
  assert.equal(answer.status, 201);
  const note = await answer.json();
  assert.equal(note.text, "buy milk");
  assert.equal(note.id, 1);
});

test("the list of notes includes what was created", async () => {
  const answer = await fetch(`${BASE}/notes`);
  const body = await answer.json();
  assert.equal(body.count, 1);
  assert.equal(body.notes[0].text, "buy milk");
});

test("one note can be read by id", async () => {
  const answer = await fetch(`${BASE}/note?id=1`);
  assert.equal(answer.status, 200);
  assert.equal((await answer.json()).text, "buy milk");
});

test("an unknown id is a 404 with a message", async () => {
  const answer = await fetch(`${BASE}/note?id=99`);
  assert.equal(answer.status, 404);
  assert.match((await answer.json()).error, /no note with id 99/);
});

test("a body that is not json is a 400, not a crash", async () => {
  const answer = await fetch(`${BASE}/notes`, { method: "POST", body: "not json at all" });
  assert.equal(answer.status, 400);
  assert.match((await answer.json()).error, /has to be json/);
});

test("a note without text is a 400 with a message", async () => {
  const answer = await fetch(`${BASE}/notes`, { method: "POST", body: JSON.stringify({}) });
  assert.equal(answer.status, 400);
  assert.match((await answer.json()).error, /needs a text field/);
});

test("a route that does not exist is a 404", async () => {
  const answer = await fetch(`${BASE}/nothing-here`);
  assert.equal(answer.status, 404);
});

test("health says how many notes there are", async () => {
  const answer = await fetch(`${BASE}/health`);
  const body = await answer.json();
  assert.equal(body.ok, true);
  assert.equal(body.notes, 1);
});
