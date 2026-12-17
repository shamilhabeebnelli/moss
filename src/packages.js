import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";

export class PackageError extends Error {
  constructor(message) {
    super(message);
    this.name = "PackageError";
  }
}

export const MANIFEST = "moss.json";
export const NATIVE_MANIFEST = "moss.manifest.moss";
export const LOCKFILE = "moss.lock";
export const MODULES_DIR = "moss_modules";

export async function readManifest(root = ".") {
  const native = join(root, NATIVE_MANIFEST);
  if (existsSync(native)) {
    const manifest = await readNativeManifest(native);
    manifest.dependencies = manifest.dependencies || {};
    return manifest;
  }
  const path = join(root, MANIFEST);
  if (!existsSync(path)) throw new PackageError(`no ${NATIVE_MANIFEST} or ${MANIFEST} here: run moss init to make one`);
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new PackageError(`${MANIFEST} is not valid json: ${error.message}`);
  }
  manifest.dependencies = manifest.dependencies || {};
  return manifest;
}

async function readNativeManifest(path) {
  const [{ compile }, { run }] = await Promise.all([import("./compiler.js"), import("./vm.js")]);
  const source = readFileSync(path, "utf8");
  let result;
  try {
    result = run(compile(source), {});
  } catch (error) {
    throw new PackageError(`${NATIVE_MANIFEST} did not run: ${error.message}`);
  }
  const value = result.globals.get("project", 0);
  if (!(value instanceof Map)) throw new PackageError(`${NATIVE_MANIFEST} should set a map called project, with name, version and dependencies`);
  const manifest = {};
  for (const [key, item] of value) {
    if (key === "dependencies") {
      if (!(item instanceof Map)) throw new PackageError(`${NATIVE_MANIFEST}: dependencies should be a map of owner/repo to ref`);
      manifest.dependencies = {};
      for (const [name, ref] of item) manifest.dependencies[String(name)] = String(ref);
    } else {
      manifest[String(key)] = item;
    }
  }
  return manifest;
}

export function writeManifest(manifest, root = ".") {
  const dependencies = manifest.dependencies || {};
  const entries = Object.entries(dependencies)
    .map(([name, ref]) => `    "${name}": "${ref}"`)
    .join(",\n");
  const body = entries.length ? `{\n${entries}\n  }` : "{}";
  const source = `let project = {
  name: "${manifest.name}",
  version: "${manifest.version}",
  dependencies: ${body}
};
`;
  writeFileSync(join(root, NATIVE_MANIFEST), source);
}

const octal = (buffer, start, length) => {
  const text = buffer.subarray(start, start + length).toString("utf8").replace(/\0.*$/, "").trim();
  return text ? parseInt(text, 8) : 0;
};

export function readTar(buffer) {
  const files = [];
  let offset = 0;
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const name = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
    const prefix = header.subarray(345, 500).toString("utf8").replace(/\0.*$/, "");
    const size = octal(header, 124, 12);
    const type = String.fromCharCode(header[156] || 48);
    const full = prefix ? `${prefix}/${name}` : name;
    offset += 512;
    if (type === "0" || type === "\0" || type === "") {
      files.push({ path: full, data: buffer.subarray(offset, offset + size) });
    }
    offset += Math.ceil(size / 512) * 512;
  }
  return files;
}

const tarballUrl = (owner, repo, ref) => `https://codeload.github.com/${owner}/${repo}/tar.gz/${ref}`;

export async function download(url, options = {}) {
  const fetcher = options.fetch || globalThis.fetch;
  if (!fetcher) throw new PackageError("this build has no fetch, so packages cannot be downloaded");
  const response = await fetcher(url);
  if (!response.ok) throw new PackageError(`${url} answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

export function unpack(tarball, destination) {
  const files = readTar(gunzipSync(tarball));
  let written = 0;
  for (const file of files) {
    const parts = file.path.split("/");
    const relative = parts.slice(1).join("/");
    if (!relative) continue;
    const target = join(destination, relative);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.data);
    written += 1;
  }
  return written;
}

export async function getDependencies(root = ".", options = {}) {
  const manifest = await readManifest(root);
  const log = options.log || (() => {});
  const lock = { dependencies: {} };
  const results = [];
  for (const [name, ref] of Object.entries(manifest.dependencies)) {
    const [owner, repo] = name.split("/");
    if (!owner || !repo) throw new PackageError(`${name} should look like owner/repo`);
    const url = tarballUrl(owner, repo, ref);
    log(`fetching ${name}@${ref}`);
    const tarball = await download(url, options);
    const destination = join(root, MODULES_DIR, owner, repo);
    const count = unpack(tarball, destination);
    const digest = createHash("sha256").update(tarball).digest("hex");
    lock.dependencies[name] = { ref, sha256: digest };
    results.push({ name, ref, files: count, path: destination });
  }
  writeFileSync(join(root, LOCKFILE), `${JSON.stringify(lock, null, 2)}\n`);
  return { results, lock };
}

export function resolvePackageImport(specifier, root) {
  const rest = specifier.slice("pkg:".length);
  const parts = rest.split("/");
  if (parts.length < 3) throw new PackageError(`package imports look like pkg:owner/repo/path, not ${specifier}`);
  const [owner, repo, ...tail] = parts;
  const base = resolve(root, MODULES_DIR, owner, repo);
  const target = tail.join("/");
  return resolve(base, target.endsWith(".moss") ? target : `${target}.moss`);
}
