import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tokenize } from "../src/lexer.js";

const roots = ["examples", "lib", "selfhost"];

const mossFiles = (directory, found = []) => {
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) mossFiles(path, found);
    else if (path.endsWith(".moss")) found.push(path);
  }
  return found;
};

const files = roots.flatMap((root) => mossFiles(root)).sort();

const lexInMoss = (paths) => {
  const answer = spawnSync(process.execPath, ["bin/moss.js", "selfhost/tokenize.moss", ...paths], {
    encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(answer.status, 0, answer.stderr);
  return answer.stdout.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
};

test("there are files to compare", () => {
  assert.ok(files.length > 10);
});

test("the lexer written in moss agrees with the reference lexer on every file", () => {
  const results = lexInMoss(files);
  assert.equal(results.length, files.length);
  for (const result of results) {
    assert.equal(result.error, undefined, `${result.file}: ${result.error}`);
    const expected = tokenize(readFileSync(result.file, "utf8"));
    assert.deepEqual(result.tokens, expected, result.file);
  }
});

test("both lexers refuse the same unexpected character", () => {
  const path = "test/fixtures/lexer/bad-character.moss";
  const [result] = lexInMoss([path]);
  assert.match(result.error, /unexpected character/);
  assert.throws(() => tokenize(readFileSync(path, "utf8")), /unexpected character/);
});

test("both lexers refuse the same unterminated string", () => {
  const path = "test/fixtures/lexer/unterminated.moss";
  const [result] = lexInMoss([path]);
  assert.match(result.error, /unterminated string/);
  assert.throws(() => tokenize(readFileSync(path, "utf8")), /unterminated string/);
});

test("numbers, escapes and comments survive the trip through moss", () => {
  const path = "test/fixtures/lexer/awkward.moss";
  const [result] = lexInMoss([path]);
  assert.equal(result.error, undefined);
  assert.deepEqual(result.tokens, tokenize(readFileSync(path, "utf8")));
});


test("locations match across CRLF, UTF-16 strings, shebangs and comments at EOF", () => {
  const dir = mkdtempSync(join(tmpdir(), "moss-lexer-"));
  try {
    const path = join(dir, "locations.moss");
    const source = '#!moss\r\nprint "കേരളം 😀";\r\n// final line';
    writeFileSync(path, source);
    const [result] = lexInMoss([path]);
    assert.deepEqual(result.tokens, tokenize(source));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("unknown escape diagnostics keep the reference location", () => {
  const dir = mkdtempSync(join(tmpdir(), "moss-lex-error-"));
  try {
    const inputs = ['print "bad\\q";', 'print "dangling\\', 'print "line\\\nnext";'];
    const paths = inputs.map((source, index) => {
      const path = join(dir, `${index}.moss`);
      writeFileSync(path, source);
      return path;
    });
    const reports = lexInMoss(paths);
    for (const [index, source] of inputs.entries()) {
      assert.throws(() => tokenize(source), (error) => error.message === reports[index].error);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const rust = "rust/target/release/moss-rs";

test("the Rust engine can run the lexer written in moss", { skip: !existsSync(rust) }, () => {
  const fixture = "test/fixtures/lexer/rust-bootstrap.moss";
  const output = spawnSync(rust, [fixture], { encoding: "utf8" });
  assert.equal(output.status, 0, output.stderr);
  const tokens = tokenize("let value = .5;\nprint value + 2;\n// tail");
  assert.deepEqual(output.stdout.trim().split("\n"), tokens.map(({ type, value, line, column }) =>
    `${type}|${value ?? "nil"}|${line}|${column}`));
});
