import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { constants, deflateRawSync, deflateSync, inflateRawSync, inflateSync } from "node:zlib";
import { runSource } from "../src/moss.js";

const host = {
  readFile: (path) => readFileSync(path, "utf8"),
  readBytes: (path) => new Uint8Array(readFileSync(path)),
  inflate: (data) => {
    try {
      return new Uint8Array(inflateSync(data));
    } catch {
      return new Uint8Array(inflateRawSync(data));
    }
  },
  deflate: (data) => new Uint8Array(deflateSync(data)),
  deflateRaw: (data) => new Uint8Array(deflateRawSync(data)),
};

const run = (source) => runSource(source, host);

test("deflate and inflate round trip, with the zlib wrapper and without it", () => {
  const source = `
let text = bytes_from_text("the quick brown fox jumps over the lazy dog, again and again and again and again");
let packed = unwrap(deflate(text));
print bytes_len(packed) < bytes_len(text);
print unwrap(inflate(packed)) == text;
let raw = unwrap(deflate_raw(text));
print unwrap(inflate(raw)) == text;
print is_err(inflate(bytes_from_codes([1, 2, 3, 4, 5])));
`;
  assert.equal(run(source), "true\ntrue\ntrue\ntrue");
});

test("stored, fixed Huffman and dynamic Huffman blocks all inflate", () => {
  const text = "moss reads a deflated stream whatever way it was packed. ".repeat(20);
  const payload = Buffer.from(text, "utf8");
  const stored = deflateSync(payload, { level: 0 });
  const fixed = deflateSync(payload, { strategy: constants.Z_FIXED });
  const dynamic = deflateSync(payload);
  assert.ok(stored.length > payload.length);
  assert.ok(dynamic.length < stored.length);
  const source = `
let stored = unwrap(inflate(bytes_from_codes(${JSON.stringify([...stored])})));
let fixed = unwrap(inflate(bytes_from_codes(${JSON.stringify([...fixed])})));
let dynamic = unwrap(inflate(bytes_from_codes(${JSON.stringify([...dynamic])})));
print unwrap(bytes_text(stored)) == unwrap(bytes_text(fixed));
print unwrap(bytes_text(fixed)) == unwrap(bytes_text(dynamic));
print bytes_len(dynamic);
print bytes_len(dynamic) == ${payload.length};
`;
  assert.equal(run(source), "true\ntrue\n" + String(payload.length) + "\ntrue");
});

test("a stream deflated by another language is read correctly", () => {
  const dir = mkdtempSync(join(tmpdir(), "moss-inflate-"));
  try {
    const rawPath = join(dir, "entry.deflate");
    const text = "hello from python's zlib, packed as a zip entry would be";
    const written = spawnSync("python3", ["-c", `
import sys, zlib
data = ${JSON.stringify(text)}.encode("utf-8")
compressor = zlib.compressobj(9, zlib.DEFLATED, -15)
packed = compressor.compress(data) + compressor.flush()
open(sys.argv[1], "wb").write(packed)
`, rawPath], { encoding: "utf8" });
    assert.equal(written.status, 0, written.stderr);
    const source = `
let packed = unwrap(read_bytes("${rawPath}"));
let plain = unwrap(inflate(packed));
print unwrap(bytes_text(plain)) == "${text}";
print bytes_len(plain);
print bytes_len(packed);
`;
    assert.equal(run(source), `true\n${Buffer.byteLength(text)}\n${readFileSync(rawPath).length}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the checker knows what inflate takes and gives", () => {
  assert.throws(() => run('inflate("text");'), /argument 1 of inflate wants bytes and is given string/);
  assert.throws(() => run('let data: bytes = inflate(bytes_from_codes([1]));'), /wants bytes and is given result<bytes>/);
});
