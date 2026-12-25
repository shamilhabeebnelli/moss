import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deflateSync, inflateRawSync, inflateSync } from "node:zlib";
import { loadModules } from "../src/modules.js";
import { compileModules } from "../src/compiler.js";

const BINARY = "rust/target/release/moss-rs";
const built = existsSync(BINARY);
const skip = built ? false : "run cargo build --release in rust/";

const TEXT = "the quick brown fox jumps over the lazy dog. the quick brown fox jumps over the lazy dog. moss packs the same bytes on both machines, and this sentence repeats so the compressor has something to find. the quick brown fox jumps over the lazy dog.";

const encodeBytecode = (bytecode) => {
  const encodeConstant = (value) => {
    if (value && typeof value === "object" && Array.isArray(value.code)) {
      return JSON.stringify({ name: value.name, arity: value.arity, params: value.params,
                              code: value.code, lines: value.lines });
    }
    return JSON.stringify(value);
  };
  const constants = bytecode.constants.map(encodeConstant).join(",");
  return `{"code":${JSON.stringify(bytecode.code)},"constants":[${constants}],"lines":${JSON.stringify(bytecode.lines)}}`;
};

const fixture = resolve("test/fixtures/host/zlib.moss");

const run = (how) => {
  const directory = mkdtempSync(join(tmpdir(), "moss-zlib-"));
  writeFileSync(join(directory, "packed.bin"), deflateSync(Buffer.from(TEXT)));
  const answer = how(directory);
  return {
    output: answer.stdout,
    error: answer.stderr,
    status: answer.status,
    packed: existsSync(join(directory, "out.bin")) ? readFileSync(join(directory, "out.bin")) : null,
    raw: existsSync(join(directory, "out.raw.bin")) ? readFileSync(join(directory, "out.raw.bin")) : null,
  };
};

const onJavaScript = () => run((directory) =>
  spawnSync("node", [resolve("bin/moss.js"), fixture], { cwd: directory, encoding: "utf8" }));

const onRust = () => run((directory) => {
  const bytecode = compileModules(loadModules(fixture));
  const path = join(directory, "zlib.json");
  writeFileSync(path, encodeBytecode(bytecode));
  return spawnSync(resolve(BINARY), ["--bytecode", path], { cwd: directory, encoding: "utf8" });
});

test("compression gives the same answers on both engines", { skip }, () => {
  const reference = onJavaScript();
  assert.equal(reference.error.trim(), "", reference.error);
  assert.equal(reference.status, 0);
  const mine = onRust();
  assert.equal(mine.error.trim(), "", mine.error);
  assert.equal(mine.status, 0);
  assert.equal(mine.output, reference.output);
  assert.match(mine.output, /the quick brown fox/);
});

test("what each engine packs, node can open", { skip }, () => {
  for (const answer of [onJavaScript(), onRust()]) {
    assert.equal(inflateSync(answer.packed).toString(), TEXT);
    assert.equal(inflateRawSync(answer.raw).toString(), TEXT);
  }
});

test("the rust engine packs smaller than the text it was given", { skip }, () => {
  const mine = onRust();
  assert.ok(mine.packed.length < Buffer.byteLength(TEXT) * 0.8, `${mine.packed.length} bytes for ${Buffer.byteLength(TEXT)}`);
  assert.equal(inflateSync(mine.packed).toString(), TEXT);
});
