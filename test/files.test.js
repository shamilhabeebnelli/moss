import test from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runSource } from "../src/moss.js";

const host = {
  readFile: (path) => readFileSync(path, "utf8"),
  writeFile: (path, text) => writeFileSync(path, text),
  appendFile: (path, text) => appendFileSync(path, text),
  readBytes: (path) => new Uint8Array(readFileSync(path)),
  writeBytes: (path, data) => writeFileSync(path, data),
  appendBytes: (path, data) => appendFileSync(path, data),
  listDir: (path) => readdirSync(path).sort(),
  makeDir: (path) => {
    mkdirSync(path, { recursive: true });
  },
  removeFile: (path) => {
    rmSync(path, { force: true });
  },
  renameFile: (from, to) => {
    renameSync(from, to);
  },
  fileSize: (path) => statSync(path).size,
};

const run = (source) => runSource(source, host);

test("text written to a file comes back unchanged, and appending keeps what was there", () => {
  const dir = mkdtempSync(join(tmpdir(), "moss-files-"));
  try {
    const path = join(dir, "note.txt");
    const source = `
let path = "${path}";
print is_ok(write_file(path, "first line\\n"));
print is_ok(append_file(path, "second line\\n"));
let text = unwrap(read_file(path));
print text == "first line\\nsecond line\\n";
print text;
print unwrap(read_file(path)) == text;
`;
    assert.equal(run(source), "true\ntrue\ntrue\nfirst line\nsecond line\n\ntrue");
    assert.equal(readFileSync(path, "utf8"), "first line\nsecond line\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bytes survive a file unchanged, including octets a string cannot hold", () => {
  const dir = mkdtempSync(join(tmpdir(), "moss-files-"));
  try {
    const path = join(dir, "raw.bin");
    const source = `
let path = "${path}";
let all = [];
for (code in 0..256) {
  push(all, code);
}
let data = bytes_from_codes(all);
print is_ok(write_bytes(path, data));
print is_ok(append_bytes(path, bytes_from_codes([0, 255])));
let back = unwrap(read_bytes(path));
print bytes_len(back);
print bytes_codes(back)[0];
print bytes_codes(back)[255];
print bytes_codes(back)[256];
print bytes_codes(back)[257];
`;
    assert.equal(run(source), "true\ntrue\n258\n0\n255\n0\n255");
    const onDisk = readFileSync(path);
    assert.equal(onDisk.length, 258);
    assert.equal(onDisk[255], 255);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a missing file and an impossible write are results, not crashes", () => {
  const dir = mkdtempSync(join(tmpdir(), "moss-files-"));
  try {
    const source = `
let missing = read_file("${join(dir, "nothing.txt")}");
print is_err(missing);
print contains(error_of(missing), "ENOENT");
let broken = write_file("/nope/never/here.txt", "x");
print is_err(broken);
print is_err(read_bytes("${join(dir, "nothing.bin")}"));
print is_err(write_bytes("/nope/never/here.bin", bytes_from_codes([1])));
`;
    assert.equal(run(source), "true\ntrue\ntrue\ntrue\ntrue");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a program can keep state across runs in a file", () => {
  const dir = mkdtempSync(join(tmpdir(), "moss-files-"));
  try {
    const path = join(dir, "counter.json");
    const source = `
let path = "${path}";
let count = 0;
if (is_ok(read_file(path))) {
  count = unwrap(parse_json(unwrap(read_file(path)))).count;
}
count = count + 1;
print count;
print is_ok(write_file(path, json_stringify({"count": count})));
`;
    assert.equal(run(source), "1\ntrue");
    assert.equal(run(source), "2\ntrue");
    assert.equal(run(source), "3\ntrue");
    assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { count: 3 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the checker knows a read gives a result and a write wants text or bytes", () => {
  assert.throws(() => run('let text: string = read_file("/tmp/x");'), /wants string and is given result<string>/);
  assert.throws(() => run('write_file("/tmp/x", bytes_from_codes([1]));'), /argument 2 of write_file wants string and is given bytes/);
  assert.throws(() => run('write_bytes("/tmp/x", "text");'), /argument 2 of write_bytes wants bytes and is given string/);
  assert.throws(() => run("read_file(12);"), /argument 1 of read_file wants string and is given number/);
});

test("a directory is made, listed, renamed in and emptied, and a missing file says why", () => {
  const dir = mkdtempSync(join(tmpdir(), "moss-dirs-"));
  try {
    const nested = join(dir, "one", "two");
    const first = join(nested, "first.txt");
    const second = join(nested, "second.txt");
    const source = `
print is_ok(make_dir("${nested}"));
print is_ok(write_file("${first}", "hello"));
print unwrap(file_size("${first}"));
print unwrap(list_dir("${nested}"));
print is_ok(rename_file("${first}", "${second}"));
print unwrap(list_dir("${nested}"));
print is_ok(remove_file("${second}"));
print unwrap(list_dir("${nested}"));
print is_ok(remove_file("${second}"));
print is_err(file_size("${second}"));
print is_err(list_dir("${join(dir, "missing")}"));
`;
    assert.equal(run(source), "true\ntrue\n5\n[first.txt]\ntrue\n[second.txt]\ntrue\n[]\ntrue\ntrue\ntrue");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
