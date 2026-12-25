import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { runSource } from "../src/moss.js";
import { requestSync } from "../src/http.js";

const PORT = 8251;
const BASE = `http://127.0.0.1:${PORT}`;
let server = null;

const run = (source) => runSource(source, { http: requestSync });

before(async () => {
  server = spawn(process.execPath, ["test/fixtures/http-server.js", String(PORT)], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the fixture server did not start")), 8000);
    server.stdout.on("data", (chunk) => {
      if (String(chunk).includes("fixture on")) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
});

after(() => {
  if (server) server.kill();
});

test("a get comes back as a result with a status and a body", () => {
  const source = `
let answer = http_get("${BASE}/hello", nil);
print(is_ok(answer));
print(unwrap(answer).status);
print(unwrap(answer).body);
`;
  assert.equal(run(source), "true\n200\nhello from the fixture");
});

test("a missing page is still a successful call with a 404", () => {
  assert.equal(run(`print(unwrap(http_get("${BASE}/missing", nil)).status);`), "404");
});

test("a caller can give an upload more than the default time", () => {
  const source = `
let body = bytes_from_text("uploaded whole");
let answer = http_post_bytes_for("${BASE}/echo", nil, body, 120000);
print(is_ok(answer));
print(unwrap(bytes_text(unwrap(answer).body)));
let read = http_get_bytes_for("${BASE}/hello", nil, 120000);
print(unwrap(bytes_text(unwrap(read).body)));
`;
  assert.equal(run(source), "true\nyou sent uploaded whole\nhello from the fixture");
});

test("a body with characters outside ascii is sent whole", () => {
  const source = `
let answer = http_post("${BASE}/echo", "clip · 4K × 30fps ✓", nil);
print(unwrap(answer).body);
`;
  assert.equal(run(source), "you sent clip · 4K × 30fps ✓");
});

test("a post sends the body and reads the answer", () => {
  const source = `
let answer = http_post("${BASE}/echo", "name=shamil", nil);
print(unwrap(answer).body);
`;
  assert.equal(run(source), "you sent name=shamil");
});

test("headers go out and come back", () => {
  const source = `
let answer = http_get("${BASE}/json", {accept: "application/json"});
let reply = unwrap(answer);
print(reply.headers["content-type"]);
`;
  assert.equal(run(source), "application/json");
});

test("json comes back parsed, and bad json is an error", () => {
  const source = `
let reply = unwrap(http_get("${BASE}/json", nil));
let data = unwrap(parse_json(reply.body));
print(data.ok);
print(data.n);
print(is_err(parse_json("not json")));
`;
  assert.equal(run(source), "true\n7\ntrue");
});

test("a refused connection is an error, not a crash", () => {
  const source = `
let answer = http_get("http://127.0.0.1:9/nothing", nil);
print(is_err(answer));
print(len(error_of(answer)) > 0);
`;
  assert.equal(run(source), "true\ntrue");
});

test("something that is not a url is an error", () => {
  assert.equal(run('print(is_err(http_get("not a url", nil)));'), "true");
});

test("http without the command line says so plainly", () => {
  assert.match(runSource('print(error_of(http_get("http://example.com", nil)));'), /http needs the command line/);
});

test("the helper reports the request deadline and timeout code", () => {
  assert.throws(() => requestSync({ url: `${BASE}/slow`, timeout: 1 }), /HTTP request exceeded 1 ms.*code=ETIMEDOUT/);
});

test("a refused TCP connection preserves the system diagnostics", () => {
  assert.throws(() => requestSync({ url: "http://127.0.0.1:1", timeout: 1500 }), /code=ECONNREFUSED.*errno=.*syscall=connect/);
});

test("an invalid URL never prints the supplied path", () => {
  assert.throws(() => requestSync({ url: "invalid private path" }), (error) => {
    assert.match(error.message, /code=ERR_INVALID_URL/);
    assert.doesNotMatch(error.message, /private path/);
    return true;
  });
});
