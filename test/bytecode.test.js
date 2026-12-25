import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadModules } from "../src/modules.js";
import { compileModules } from "../src/compiler.js";
import { run } from "../src/vm.js";

const BINARY = "rust/target/release/moss-rs";
const built = existsSync(BINARY);
const skip = built ? false : "run cargo build --release in rust/";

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

const unsupported = (path) => {
  const source = readFileSync(path, "utf8");
  if (/heap_stats|gc\(/.test(source)) return "collector";
  if (/http_get|http_post|http_get_bytes|http_post_bytes|env\(|serve\(|serve_routes\(/.test(source)) return "host calls";
  if (/read_file|write_file|append_file|read_bytes|write_bytes|append_bytes|list_dir|make_dir|remove_file|rename_file|file_size/.test(source)) return "file calls";
  if (/bytes_from_codes|bytes_from_text|base64_|inflate|deflate|zip/.test(source)) return "bytes calls";
  if (/clock\(|sleep\(|run\(/.test(source)) return "clock and process calls";
  return null;
};

const programs = () => [
  ...readdirSync("bench/moss").map((name) => `bench/moss/${name}`),
  ...readdirSync("examples")
    .filter((name) => name.endsWith(".moss"))
    .map((name) => `examples/${name}`)
    .filter((path) => unsupported(path) === null),
];

const reference = (file) => {
  const bytecode = compileModules(loadModules(file));
  return run(bytecode, { maxSteps: 500_000_000 }).output.join("\n").trim();
};

test("the rust engine is built", { skip }, () => {
  assert.ok(built);
});

test("the bytecode the compiler writes runs the same on both engines", { skip }, () => {
  const files = programs();
  assert.ok(files.length >= 5, "the comparison needs programs to compare");
  const directory = mkdtempSync(join(tmpdir(), "moss-bytecode-"));
  for (const file of files) {
    const bytecode = compileModules(loadModules(file));
    const path = join(directory, `${file.replace(/[^a-z0-9]+/gi, "-")}.json`);
    writeFileSync(path, encodeBytecode(bytecode));
    const answer = spawnSync(BINARY, ["--bytecode", path], { encoding: "utf8" });
    assert.equal(answer.stderr.trim(), "", `${file}: ${answer.stderr.trim()}`);
    assert.equal(answer.status, 0, `${file} exited ${answer.status}`);
    assert.equal(answer.stdout.trim(), reference(file), `${file} disagrees`);
  }
});

test("the engine runs bytecode that never came from a source file", { skip }, () => {
  const directory = mkdtempSync(join(tmpdir(), "moss-handwritten-"));
  const path = join(directory, "handwritten.json");
  writeFileSync(path, JSON.stringify({
    code: [["CLOSURE", 0], ["DEFINE", 1], ["GET", 1], ["CONST", 2], ["CALL", 1], ["PRINT", null],
           ["CONST", 3], ["CONST", 4], ["ADD", null], ["PRINT", null], ["HALT", null]],
    constants: [
      { name: "twice", arity: 1, params: ["n"],
        code: [["GET", 5], ["CONST", 3], ["MUL", null], ["RETURN", null]], lines: [1, 1, 1, 1] },
      "twice", 21, 2, 3, "n",
    ],
    lines: [1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 3],
  }));
  const answer = spawnSync(BINARY, ["--bytecode", path], { encoding: "utf8" });
  assert.equal(answer.stderr.trim(), "");
  assert.equal(answer.stdout.trim(), "42\n5");
});

test("the engine refuses bytecode it cannot read", { skip }, () => {
  const directory = mkdtempSync(join(tmpdir(), "moss-broken-"));
  const path = join(directory, "broken.json");
  writeFileSync(path, "{\"code\":[[\"WAT\",null]],\"constants\":[],\"lines\":[1]}");
  const answer = spawnSync(BINARY, ["--bytecode", path], { encoding: "utf8" });
  assert.equal(answer.status, 1);
  assert.match(answer.stderr, /unknown instruction WAT/);
});
