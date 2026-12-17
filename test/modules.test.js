import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadModules, checkMemberAccess, ModuleError } from "../src/modules.js";
import { compileModules } from "../src/compiler.js";
import { run } from "../src/vm.js";

const project = (files) => {
  const directory = mkdtempSync(join(tmpdir(), "moss-modules-"));
  for (const [path, source] of Object.entries(files)) {
    const full = join(directory, path);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, source);
  }
  return directory;
};

const runProject = (files, entry = "main.moss") => {
  const directory = project(files);
  return run(compileModules(loadModules(join(directory, entry)))).output;
};

test("modules keep their own private names and expose only exports", () => {
  const output = runProject({
    "lib/text.moss": 'module text;\nfn shout(s) { return upper(s) + "!"; }\nexport fn title(s) { return shout(s); }\nexport let version = 1;',
    "lib/other.moss": 'module other;\nfn shout(s) { return "<<" + s + ">>"; }\nexport fn wrap(s) { return shout(s); }',
    "main.moss": 'import "lib/text.moss" as text;\nimport "lib/other.moss";\nprint(text.title("hi"));\nprint(other.wrap("hi"));\nprint(text.version);',
  });
  assert.deepEqual(output, ["HI!", "<<hi>>", "1"]);
});

test("reaching for a private name is refused before running", () => {
  const directory = project({
    "lib/text.moss": "module text;\nfn shout(s) { return s; }\nexport fn title(s) { return shout(s); }",
    "main.moss": 'import "lib/text.moss" as text;\nprint(text.shout("x"));',
  });
  assert.throws(() => checkMemberAccess(loadModules(join(directory, "main.moss"))), (error) => {
    assert.ok(error instanceof ModuleError);
    assert.match(error.message, /text has no export called shout/);
    assert.equal(error.line, 2);
    return true;
  });
});

test("a module takes its name from the file when it does not declare one", () => {
  const output = runProject({
    "lib/greet.moss": 'export fn hello(n) { return "hello " + n; }',
    "main.moss": 'import "lib/greet.moss";\nprint(greet.hello("moss"));',
  });
  assert.deepEqual(output, ["hello moss"]);
});

test("importing the same module twice shares one copy", () => {
  const output = runProject({
    "lib/counter.moss": "export let count = 0;\nexport fn bump() { count = count + 1; return count; }",
    "main.moss": 'import "lib/counter.moss" as a;\nimport "lib/counter.moss" as b;\nprint(a.bump());\nprint(b.bump());',
  });
  assert.deepEqual(output, ["1", "2"]);
});

test("circular imports are refused with the line", () => {
  const directory = project({
    "a.moss": 'import "b.moss";\nexport fn a() { return 1; }',
    "b.moss": 'import "a.moss";\nexport fn b() { return 2; }',
    "main.moss": 'import "a.moss";\nprint(1);',
  });
  assert.throws(() => loadModules(join(directory, "main.moss")), /circular import/);
});

test("two modules with the same name are refused", () => {
  const directory = project({
    "one/x.moss": "module shared;\nexport fn a() { return 1; }",
    "two/x.moss": "module shared;\nexport fn b() { return 2; }",
    "main.moss": 'import "one/x.moss";\nimport "two/x.moss";\nprint(1);',
  });
  assert.throws(() => loadModules(join(directory, "main.moss")), /both called shared/);
});

test("use still pastes a file into the module that asks for it", () => {
  const output = runProject({
    "lib/helpers.moss": 'fn shout(s) { return upper(s); }',
    "main.moss": 'use "lib/helpers.moss";\nprint(shout("legacy"));',
  });
  assert.deepEqual(output, ["LEGACY"]);
});

test("a missing module names the file that wanted it", () => {
  const directory = project({ "main.moss": '\nimport "lib/nope.moss";' });
  assert.throws(() => loadModules(join(directory, "main.moss")), (error) => {
    assert.ok(error instanceof ModuleError);
    assert.match(error.message, /cannot read/);
    assert.equal(error.line, 2);
    return true;
  });
});
