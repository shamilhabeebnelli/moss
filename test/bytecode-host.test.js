import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadModules } from "../src/modules.js";
import { compileModules } from "../src/compiler.js";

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

const fixture = resolve("test/fixtures/host/host.moss");

const inNewDirectory = (work) => {
  const directory = mkdtempSync(join(tmpdir(), "moss-host-"));
  return work(directory);
};

const onJavaScript = () => inNewDirectory((directory) => {
  const answer = spawnSync("node", [resolve("bin/moss.js"), fixture], { cwd: directory, encoding: "utf8" });
  return { output: answer.stdout, error: answer.stderr, status: answer.status };
});

const onRust = () => inNewDirectory((directory) => {
  const bytecode = compileModules(loadModules(fixture));
  const path = join(directory, "host.json");
  writeFileSync(path, encodeBytecode(bytecode));
  const answer = spawnSync(resolve(BINARY), ["--bytecode", path], { cwd: directory, encoding: "utf8" });
  return { output: answer.stdout, error: answer.stderr, status: answer.status };
});

test("the rust engine is built", { skip }, () => {
  assert.ok(built);
});

test("the host builtins give the same answers on both engines", { skip }, () => {
  const reference = onJavaScript();
  assert.equal(reference.error.trim(), "", reference.error);
  assert.equal(reference.status, 0);
  assert.ok(reference.output.trim().split("\n").length >= 20, "the fixture should exercise the whole host");
  const mine = onRust();
  assert.equal(mine.error.trim(), "", mine.error);
  assert.equal(mine.status, 0);
  assert.equal(mine.output, reference.output);
});

test("the files and directories the program made are really on disk", { skip }, () => {
  const state = inNewDirectory((directory) => {
    const bytecode = compileModules(loadModules(fixture));
    const path = join(directory, "host.json");
    writeFileSync(path, encodeBytecode(bytecode));
    spawnSync(resolve(BINARY), ["--bytecode", path], { cwd: directory, encoding: "utf8" });
    return {
      made: existsSync(join(directory, "work/nested/deeper")),
      removed: existsSync(join(directory, "work/nested/hello.bin")),
    };
  });
  assert.equal(state.made, true, "make_dir should have made work/nested/deeper");
  assert.equal(state.removed, false, "remove_file should have removed work/nested/hello.bin");
});

test("a missing program is an error value, the same on both engines", { skip }, () => {
  const program = `let answer = run(["there-is-no-such-program-anywhere"], 500);
print(is_err(answer));
print(is_ok(answer));
if (is_ok(answer)) {
  print(unwrap(answer).status);
  print(unwrap(answer).timed_out);
}
`;
  const reference = inNewDirectory((directory) => {
    writeFileSync(join(directory, "missing.moss"), program);
    return spawnSync("node", [resolve("bin/moss.js"), "missing.moss"], { cwd: directory, encoding: "utf8" });
  });
  const mine = inNewDirectory((directory) => {
    writeFileSync(join(directory, "missing.moss"), program);
    const bytecode = compileModules(loadModules(join(directory, "missing.moss")));
    const path = join(directory, "missing.json");
    writeFileSync(path, encodeBytecode(bytecode));
    return spawnSync(resolve(BINARY), ["--bytecode", path], { cwd: directory, encoding: "utf8" });
  });
  assert.equal(mine.stdout, reference.stdout);
});
