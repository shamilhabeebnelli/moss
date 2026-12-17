# moss

A small programming language with its own lexer, parser, bytecode compiler and stack virtual machine.

It is not a wrapper around another language and it is not an interpreter walking the syntax tree. Source
becomes instructions, the instructions run on a stack machine, and errors carry the line they came from.

Playground: https://shamilhabeebnelli.github.io/moss/playground/ - the whole language compiles and runs in
the browser, no server.

## The language in one page

```
let name = "moss";
let count = 0;

while (count < 3) {
  count = count + 1;
  print(name + " " + count);
}

fn fib(n) {
  if (n < 2) {
    return n;
  }
  return fib(n - 1) + fib(n - 2);
}

fn counter(start) {
  let n = start;
  return fn() {
    n = n + 1;
    return n;
  };
}

let scores = {ada: 3, grace: 7};
scores.alan = 5;
for (who in keys(scores)) {
  print(who + ": " + scores[who]);
}

let words = split("the quick brown fox", " ");
for (word in words) {
  print(upper(word));
}

for (i in 1..10) {
  if (i == 4) { continue; }
  if (i == 8) { break; }
  print(i);
}
```

Values are numbers, strings, booleans, nil, lists, maps and functions. Functions are first class and
close over the scope they were made in, which is what makes `counter` work: each call to `counter` gets
its own `n`.

Built in: `len`, `str`, `num`, `type`, `push`, `pop`, `keys`, `has`, `split`, `join`, `upper`, `lower`,
`print`.

## How it works

1. `src/lexer.js` - characters to tokens, with line and column on every token, comments, escapes and
   two-character operators.
2. `src/parser.js` - tokens to a syntax tree with precedence climbing for binary operators, right
   associative assignment, and statements for `let`, `fn`, `if`, `while`, `for`, `return`, `break`,
   `continue`.
3. `src/checker.js` - reads the whole program before anything runs and refuses the mistakes that can be
   found without running it: a name that does not exist, a call with the wrong number of arguments, a
   `return` outside a function. It also warns when a function never returns a value, since that silently
   becomes nil at the call site.
4. `src/compiler.js` - syntax tree to bytecode. Control flow becomes jumps, `for` loops are compiled to
   a counted loop over hidden variables, `and`/`or` short circuit with jumps, and every instruction
   carries the line it came from.
5. `src/vm.js` - a stack machine with call frames, lexical environments and closures. It has a step
   limit so a runaway program stops instead of freezing the page.
6. `playground/` - the browser page. Same modules, no build step.

## Run it

```
node --test test/*.test.js
node bin/moss.js examples/fizzbuzz.moss
node bin/moss.js            # repl
```

## Tests

40 tests, and they are the point:

- **Twenty golden programs** with exact expected output: arithmetic and precedence, strings, booleans,
  loops, ranges, list iteration, recursion, closures, list and map mutation, `break`/`continue`, nil and
  type names, block shadowing, early return.
- **Lexer**: tokens, escapes, comments, line counting, and a bad character failing with line and column.
- **Parser**: precedence, right-associative assignment, lists, maps, member and index assignment, and
  missing punctuation failing with the line it happened on.
- **Checking before running**: an undefined name, a wrong argument count and a `return` outside a
  function are all refused before the program starts, each naming its line, and a function that never
  returns a value produces a warning instead of a surprise nil.
- **Errors**: a runtime type error names the line, a parse error names the line, calling a number fails
  with a message a person can read.

Two bugs the tests caught, worth naming because they are the kind that hide:

1. `break` jumped to an unpatched instruction address, which meant a null target and an infinite loop.
2. `continue` in a `for` loop jumped back to the condition and skipped the increment, so the loop never
   advanced. It now jumps to the increment, and unwinds any scopes it is leaving on the way.

## Where it does badly, stated plainly

- **Name lookup walks the environment chain at runtime.** A real compiler resolves each name to a slot
  at compile time; this one looks the name up through parent scopes on every access. Correct, and
  slower than it needs to be.
- **The checking pass is not a type system.** It catches names that do not exist, wrong argument counts
  for calls it can see the function for, and `return` in the wrong place. It does not know that a
  variable holds a number in one branch and a string in another, and a call through a variable holding a
  function is not arity checked.
- **Numbers are JavaScript doubles.** `0.1 + 0.2` is not `0.3`, and there are no integers.
- **No exceptions.** There is no `try`, no `throw`; errors stop the program with a line number.
- **No modules or imports.** One file per program, plus the builtins.
- **Recursion is limited by the host stack.** Deep recursion fails with a JavaScript stack overflow
  rather than a moss error.
- **No garbage collector of its own.** It relies on the host's; a long-running program that drops lists
  relies on JavaScript to reclaim them.
- **The step limit is a blunt instrument.** A program that legitimately needs more than two million
  instructions in the playground is stopped.
- **No optimisations.** No constant folding, no dead code elimination, no inlining.

## Licence

GPL-3.0-or-later for the whole thing, LGPL-3.0-or-later for the reusable pieces (`lexer.js`,
`parser.js`, `compiler.js`, `vm.js`) so they can be lifted into another project. See `LICENSE` and
`LICENSE.LGPL`. No MIT.
