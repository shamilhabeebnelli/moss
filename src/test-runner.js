import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { loadModules } from "./modules.js";
import { compileModules } from "./compiler.js";
import { run, callFunction } from "./vm.js";
import { requestSync } from "./http.js";
import { fileHost } from "./host.js";

export const TEST_SUFFIX = "_test.moss";

export function findTestFiles(directory, found = []) {
  for (const entry of readdirSync(directory)) {
    if (entry === "node_modules" || entry === "moss_modules" || entry === ".git") continue;
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) findTestFiles(path, found);
    else if (path.endsWith(TEST_SUFFIX)) found.push(path);
  }
  return found.sort();
}

export function runTestFile(file, options = {}) {
  const cases = [];
  const output = [];
  const collect = {
    register(name, fn, line) {
      cases.push({ name, fn, line });
    },
  };
  const bytecode = compileModules(loadModules(file));
  run(bytecode, {
    output,
    http: options.http || requestSync,
    env: (name) => process.env[name],
    ...fileHost(options.argv || []),
    tests: collect,
    onOutput: () => {},
    maxSteps: 500_000_000,
  });

  const results = [];
  for (const item of cases) {
    try {
      callFunction(item.fn, [], {
        output,
        http: options.http || requestSync,
        env: (name) => process.env[name],
        ...fileHost(options.argv || []),
        tests: collect,
        maxSteps: 500_000_000,
      });
      results.push({ name: item.name, passed: true });
    } catch (error) {
      results.push({ name: item.name, passed: false, message: error.message });
    }
  }
  return { file, cases: results, output };
}

export function runTests(files, options = {}) {
  const reports = [];
  let passed = 0;
  let failed = 0;
  for (const file of files) {
    const report = runTestFile(file, options);
    for (const item of report.cases) {
      if (item.passed) passed += 1;
      else failed += 1;
    }
    reports.push(report);
  }
  return { reports, passed, failed };
}
