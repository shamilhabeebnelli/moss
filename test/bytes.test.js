import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runSource } from "../src/moss.js";
import { requestSync } from "../src/http.js";

const run = (source) => runSource(source, { http: requestSync });

test("a bytes value is octets, and every builtin that takes or gives one agrees", () => {
  const source = `
let data = bytes_from_codes([80, 75, 3, 4, 0, 255]);
print type(data);
print bytes_len(data);
print bytes_codes(data);
print len(data);
print bytes_codes(bytes_slice(data, 1, 3));
print bytes_codes(bytes_join([bytes_slice(data, 0, 2), bytes_slice(data, 4, 6)]));
print data == bytes_from_codes([80, 75, 3, 4, 0, 255]);
print data == bytes_from_codes([80, 75, 3, 4, 0, 254]);
print data;
`;
  assert.equal(run(source), [
    "bytes", "6", "[80, 75, 3, 4, 0, 255]", "6", "[75, 3]", "[80, 75, 0, 255]", "true", "false", "<bytes 6>",
  ].join("\n"));
});

test("bytes hold every octet, including the ones a string cannot carry", () => {
  const source = `
let all = [];
for (code in 0..256) {
  push(all, code);
}
let data = bytes_from_codes(all);
print bytes_len(data);
print len(bytes_codes(data));
print bytes_codes(data)[0];
print bytes_codes(data)[255];
print base64_encode(data);
`;
  const expected = Buffer.from(Array.from({ length: 256 }, (_, index) => index)).toString("base64");
  assert.equal(run(source), `256\n256\n0\n255\n${expected}`);
});

test("text and bytes convert through utf-8, and a broken byte sequence is refused", () => {
  const source = `
print bytes_codes(bytes_from_text("héllo"));
print unwrap(bytes_text(bytes_from_text("héllo")));
print is_err(bytes_text(bytes_from_codes([255, 254])));
print is_err(base64_decode("not base64!"));
print bytes_codes(unwrap(base64_decode(base64_encode(bytes_from_codes([0, 127, 128, 255])))));
`;
  assert.equal(run(source), "[104, 195, 169, 108, 108, 111]\nhéllo\ntrue\ntrue\n[0, 127, 128, 255]");
});

test("a byte outside 0 to 255 is refused rather than wrapped", () => {
  assert.throws(() => run("print bytes_from_codes([256]);"), /whole numbers from 0 to 255/);
  assert.throws(() => run('print bytes_from_codes([1, "two"]);'), /whole numbers from 0 to 255/);
  assert.throws(() => run('print bytes_len("text");'), /argument 1 of bytes_len wants bytes and is given string/);
});

test("json refuses bytes instead of corrupting them", () => {
  assert.throws(() => run("print json_stringify(bytes_from_codes([1, 2]));"), /json cannot carry bytes/);
});

test("bytes survive an http round trip unchanged", async () => {
  const server = spawn(process.execPath, ["test/fixtures/bytes-echo.js"], { stdio: ["ignore", "pipe", "inherit"] });
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the echo server did not start")), 8000);
    server.stdout.on("data", (chunk) => {
      const text = String(chunk);
      if (text.includes("echo on")) {
        clearTimeout(timer);
        resolve(Number(text.trim().split(" ").pop()));
      }
    });
  });
  try {
    const source = `
let payload = bytes_from_codes([80, 75, 3, 4, 0, 255, 10, 13, 26]);
let answer = http_post_bytes("http://127.0.0.1:${port}/echo", {"content-type": "application/octet-stream"}, payload);
print is_ok(answer);
print unwrap(answer).status;
print bytes_codes(unwrap(answer).body);
print unwrap(answer).body == payload;
let fetched = http_get_bytes("http://127.0.0.1:${port}/fixed", nil);
print bytes_codes(unwrap(fetched).body);
`;
    assert.equal(run(source), [
      "true", "200", "[80, 75, 3, 4, 0, 255, 10, 13, 26]", "true", "[0, 255, 128, 13, 10]",
    ].join("\n"));
  } finally {
    server.kill();
  }
});

test("a zip built in moss is a real zip, and its bytes round trip through http_post_bytes", async () => {
  const server = spawn(process.execPath, ["test/fixtures/bytes-echo.js"], { stdio: ["ignore", "pipe", "inherit"] });
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the echo server did not start")), 8000);
    server.stdout.on("data", (chunk) => {
      const text = String(chunk);
      if (text.includes("echo on")) {
        clearTimeout(timer);
        resolve(Number(text.trim().split(" ").pop()));
      }
    });
  });
  const dir = mkdtempSync(join(tmpdir(), "moss-zip-"));
  try {
    const output = spawnSync(process.execPath, ["bin/moss.js", "examples/zip_bytes.moss", `http://127.0.0.1:${port}/echo`], {
      encoding: "utf8", timeout: 60_000,
    });
    assert.equal(output.status, 0, output.stderr);
    assert.match(output.stdout, /round trip identical: true/);
    const line = output.stdout.split("\n").find((entry) => entry.startsWith("zip base64: "));
    assert.ok(line);
    const archive = join(dir, "built.zip");
    writeFileSync(archive, Buffer.from(line.slice("zip base64: ".length), "base64"));
    const checked = spawnSync("python3", ["-c", `
import zipfile, sys
with zipfile.ZipFile(sys.argv[1]) as bundle:
    names = bundle.namelist()
    print(",".join(names))
    print(bundle.read("hello.txt").decode("utf-8"))
    print(list(bundle.read("raw.bin")))
    print(bundle.testzip())
`, archive], { encoding: "utf8" });
    assert.equal(checked.status, 0, checked.stderr);
    assert.deepEqual(checked.stdout.trim().split("\n"), ["hello.txt,raw.bin", "hello from moss", "[0, 1, 2, 250, 255]", "None"]);
    assert.equal(readFileSync(archive).length > 0, true);
  } finally {
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
