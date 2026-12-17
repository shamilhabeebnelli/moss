import { spawnSync } from "node:child_process";
import { writeFileSync, existsSync } from "node:fs";
import { cpus, totalmem, platform, arch, release } from "node:os";
import { performance } from "node:perf_hooks";

const TASKS = ["sum_loop", "fib", "list_push", "string_build", "map_build"];
const RUNS = Number(process.env.BENCH_RUNS || 3);

const LANGUAGES = [
  { name: "moss", file: (task) => `bench/moss/${task}.moss`, command: (file) => [process.execPath, ["bin/moss.js", file]] },
  { name: "python", file: (task) => `bench/python/${task}.py`, command: (file) => ["python3", [file]] },
  { name: "node", file: (task) => `bench/javascript/${task}.js`, command: (file) => [process.execPath, [file]] },
  { name: "ruby", file: (task) => `bench/ruby/${task}.rb`, command: (file) => ["ruby", [file]] },
  { name: "moss-rs", file: (task) => `bench/moss/${task}.moss`, command: (file) => ["rust/target/release/moss-rs", [file]], needsPath: true },
];

const has = (binary) => binary.includes("/") ? existsSync(binary) : spawnSync("which", [binary], { stdio: "ignore" }).status === 0;

const timeOnce = (binary, args) => {
  const started = performance.now();
  const run = spawnSync(binary, args, { encoding: "utf8" });
  const took = performance.now() - started;
  if (run.status !== 0) throw new Error(`${binary} ${args.join(" ")} failed: ${run.stderr}`);
  return { took, output: run.stdout.trim() };
};

const results = {};
const outputs = {};

for (const language of LANGUAGES) {
  if (!has(language.command(language.file(TASKS[0]))[0])) {
    results[language.name] = null;
    continue;
  }
  results[language.name] = {};
  for (const task of TASKS) {
    const file = language.file(task);
    if (!existsSync(file)) continue;
    const [binary, args] = language.command(file);
    let best = Infinity;
    let output = "";
    for (let attempt = 0; attempt < RUNS; attempt += 1) {
      const run = timeOnce(binary, args);
      if (run.took < best) {
        best = run.took;
        output = run.output;
      }
    }
    results[language.name][task] = best;
    outputs[task] = outputs[task] || output;
    if (outputs[task] !== output) throw new Error(`${language.name} and another language disagree on ${task}: ${output} vs ${outputs[task]}`);
  }
}

const present = LANGUAGES.map((language) => language.name).filter((name) => results[name]);
const seconds = (value) => `${(value / 1000).toFixed(2)}s`;

const engines = present.filter((name) => name.startsWith("moss"));
const others = present.filter((name) => !name.startsWith("moss"));

let table = `| task | ${present.join(" | ")} | best moss against the rest |\n| --- | ${present.map(() => "---").join(" | ")} | --- |\n`;
for (const task of TASKS) {
  const cells = present.map((name) => seconds(results[name][task]));
  const engine = Math.min(...engines.map((name) => results[name][task]));
  const slowest = Math.max(...others.map((name) => results[name][task]));
  const fastest = Math.min(...others.map((name) => results[name][task]));
  const against = engine <= fastest
    ? `${(fastest / engine).toFixed(1)}x faster than the fastest of them`
    : `${(engine / slowest).toFixed(1)}x slower than the slowest of them`;
  table += `| ${task} | ${cells.join(" | ")} | ${against} |\n`;
}

const machine = `${cpus()[0].model.trim()}, ${cpus().length} cores, ${(totalmem() / 1024 ** 3).toFixed(0)} GB, ${platform()} ${release()}, ${arch()}`;
const report = `# Benchmark\n\nMachine: ${machine}\nNode: ${process.version}\nBest of ${RUNS} runs, wall clock, whole process, including startup.\n\n${table}\nReproduce with \`node bench/run.js\` (set \`BENCH_RUNS\` for more runs). A language that is not installed is left out.\n`;

console.log(table);
console.log(machine);
writeFileSync("bench/RESULTS.md", report);
