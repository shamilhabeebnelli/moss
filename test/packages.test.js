import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { getDependencies, readManifest, readTar, resolvePackageImport, unpack, PackageError } from "../src/packages.js";

const header = (name, size) => {
  const block = Buffer.alloc(512, 0);
  block.write(name, 0, 100, "utf8");
  block.write("0000644\0", 100);
  block.write("0000000\0", 108);
  block.write("0000000\0", 116);
  block.write(`${size.toString(8).padStart(11, "0")}\0`, 124);
  block.write("00000000000\0", 136);
  block.write("        ", 148);
  block.write("0", 156);
  block.write("ustar\0", 257);
  block.write("00", 263);
  return block;
};

const makeTarball = (files) => {
  const parts = [];
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content, "utf8");
    parts.push(header(name, data.length), data, Buffer.alloc((512 - (data.length % 512)) % 512, 0));
  }
  parts.push(Buffer.alloc(1024, 0));
  return gzipSync(Buffer.concat(parts));
};

const project = (manifest) => {
  const directory = mkdtempSync(join(tmpdir(), "moss-pkg-"));
  writeFileSync(join(directory, "moss.json"), JSON.stringify(manifest));
  return directory;
};

test("the tar reader finds files and their bytes", () => {
  const tarball = makeTarball({ "repo-1.0.0/lib/a.moss": "export fn a() { return 1; }", "repo-1.0.0/README.md": "hi" });
  const files = readTar(gunzipSync(tarball));
  assert.deepEqual(files.map((file) => file.path), ["repo-1.0.0/lib/a.moss", "repo-1.0.0/README.md"]);
  assert.equal(files[0].data.toString("utf8"), "export fn a() { return 1; }");
});

test("a package is downloaded, unpacked and locked", async () => {
  const directory = project({ name: "app", dependencies: { "someone/kit": "v1.0.0" } });
  const tarball = makeTarball({ "kit-1.0.0/lib/kit.moss": "export fn hi() { return 1; }" });
  const fetcher = async (url) => {
    assert.match(url, /codeload\.github\.com\/someone\/kit\/tar\.gz\/v1\.0\.0/);
    return { ok: true, status: 200, arrayBuffer: async () => tarball.buffer.slice(tarball.byteOffset, tarball.byteOffset + tarball.byteLength) };
  };
  const { results, lock } = await getDependencies(directory, { fetch: fetcher });
  assert.equal(results[0].files, 1);
  assert.ok(existsSync(join(directory, "moss_modules", "someone", "kit", "lib", "kit.moss")));
  assert.equal(lock.dependencies["someone/kit"].ref, "v1.0.0");
  const written = JSON.parse(readFileSync(join(directory, "moss.lock"), "utf8"));
  assert.match(written.dependencies["someone/kit"].sha256, /^[a-f0-9]{64}$/);
});

test("a failed download is an error, not a silent empty directory", async () => {
  const directory = project({ name: "app", dependencies: { "someone/missing": "v9" } });
  const fetcher = async () => ({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) });
  await assert.rejects(() => getDependencies(directory, { fetch: fetcher }), /answered 404/);
});

test("package import paths resolve inside moss_modules", () => {
  const directory = project({ name: "app" });
  const resolved = resolvePackageImport("pkg:someone/kit/lib/kit", directory);
  assert.equal(resolved, join(directory, "moss_modules", "someone", "kit", "lib", "kit.moss"));
  assert.throws(() => resolvePackageImport("pkg:short", directory), PackageError);
});

test("a missing manifest says how to make one", async () => {
  const directory = mkdtempSync(join(tmpdir(), "moss-pkg-"));
  await assert.rejects(() => readManifest(directory), /run moss init/);
});

test("a manifest written in moss is read like the json one", async () => {
  const directory = mkdtempSync(join(tmpdir(), "moss-native-"));
  writeFileSync(join(directory, "moss.manifest.moss"), `
let project = {
  name: "demo",
  version: "0.2.0",
  dependencies: {
    "someone/thing": "v1.2.3"
  }
};
`);
  const manifest = await readManifest(directory);
  assert.equal(manifest.name, "demo");
  assert.equal(manifest.version, "0.2.0");
  assert.deepEqual(manifest.dependencies, { "someone/thing": "v1.2.3" });
});
