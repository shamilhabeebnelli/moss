import { evaluate } from "../src/moss.js";
import { LexError } from "../src/lexer.js";
import { ParseError } from "../src/parser.js";
import { CompileError } from "../src/compiler.js";
import { RuntimeError } from "../src/vm.js";
import { CheckError } from "../src/checker.js";

const code = document.getElementById("code");
const output = document.getElementById("output");
const status = document.getElementById("status");
const examples = document.getElementById("examples");

const library = {
  basics: `let name = "moss";
let count = 0;

while (count < 3) {
  count = count + 1;
  print(name + " " + count);
}

fn greet(who) {
  return "hello, " + who;
}

print(greet("world"));`,
  fib: `fn fib(n) {
  if (n < 2) {
    return n;
  }
  return fib(n - 1) + fib(n - 2);
}

for (i in 0..10) {
  print(fib(i));
}`,
  closures: `fn counter(start) {
  let n = start;
  return fn() {
    n = n + 1;
    return n;
  };
}

let a = counter(0);
let b = counter(10);
a();
a();
print(a());
print(b());`,
  collections: `let scores = {ada: 3, grace: 7};
scores.alan = 5;

let names = keys(scores);
for (name in names) {
  print(name + ": " + scores[name]);
}

let total = 0;
for (name in names) {
  total = total + scores[name];
}
print("total " + total);`,
  strings: `let line = "the quick brown fox";
let words = split(line, " ");
print(len(words));

let out = [];
for (word in words) {
  push(out, upper(word));
}
print(join(out, "-"));`,
};

const show = (text, isError) => {
  output.textContent = text;
  output.classList.toggle("error", Boolean(isError));
};

const runProgram = () => {
  const started = performance.now();
  try {
    const result = evaluate(code.value, { maxSteps: 2_000_000 });
    const elapsed = Math.round(performance.now() - started);
    show(result.output.join("\n") || "(no output)");
    status.textContent = result.warnings.length
      ? `ran in ${elapsed} ms, ${result.warnings.length} warning(s): ${result.warnings[0]}`
      : `ran in ${elapsed} ms`;
  } catch (error) {
    const known = error instanceof LexError || error instanceof ParseError || error instanceof CheckError || error instanceof CompileError || error instanceof RuntimeError;
    show(known ? error.message : `internal error: ${error.message}`, true);
    status.textContent = known ? "stopped with an error" : "internal error";
  }
};

code.value = library.basics;
examples.addEventListener("change", () => {
  code.value = library[examples.value];
  runProgram();
});
document.getElementById("run").addEventListener("click", runProgram);
code.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
    event.preventDefault();
    runProgram();
  }
});

runProgram();
