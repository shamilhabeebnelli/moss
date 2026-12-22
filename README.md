# moss

A programming language with its own lexer, parser, bytecode compiler, stack virtual machine, module
system, static type checker, result values, collector and HTTP client, and a second engine written in
Rust. It is not a wrapper around another language and it is not an interpreter walking the syntax tree:
source becomes instructions, the instructions run on a stack machine, and errors carry the line they came
from.

Two engines, one language. `src/` is the reference implementation and the one with every feature above;
`rust/` is a Rust engine that runs the same programs and prints the same output, and it is the fast one.
A test runs both and refuses to pass unless they agree.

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

Built in:

- text: `len`, `str`, `split`, `join`, `upper`, `lower`, `trim`, `contains`, `replace`, `slice`
- numbers: `num`, `abs`, `floor`, `ceil`, `round`, `sqrt`, `min`, `max`
- lists and maps: `push`, `pop`, `keys`, `has`, `sort`, `reverse`, `sum`, `type`
- data: `json_parse`, `json_stringify`
- web: `serve`, `text`, `html`, `json`, `status`, `redirect`, `query`
- `print`

## Types

Annotations are optional, and they are enforced where you write them:

```
fn add(a: number, b: number) -> number {
  return a + b;
}

let total: number = add(1, 2);
let names: list<string> = ["ada", "grace"];
let scores: map<number> = {ada: 3};
let callback: fn(number) -> string = fn(n: number) -> string { return str(n); };
let anything: any = whatever;
```

- A wrong argument, initializer or return is refused before the program runs, with the line:
  `argument 1 of add wants number and is given string at line 4`.
- Unannotated code stays dynamic. `fn join_them(a, b) { return a + b; }` still accepts anything, so
  existing moss code keeps working.
- Inference fills the gaps: a function's return type is inferred from its returns, list and map element
  types from their literals, and a function value gets a function type.
- `any` is the explicit escape hatch. Nothing becomes `any` silently in a typed position, and an
  annotated binding is checked item by item when it is a list or map literal.
- Operators are typed: `+` on number and string, `-` on numbers, comparisons only between the same kind.

## Modules

Every file can be a module. A module declares its name, exports what it wants the world to see, and
keeps everything else private:

```
module text;

fn shout(inner) {
  return upper(inner) + "!";
}

export fn title(text) {
  return shout(text);
}

export let version = 1;
```

```
import "lib/text.moss" as text;
import "lib/lists.moss";

print(text.title("hello"));
print(lists.unique([1, 1, 2]));
```

- Two modules may both have a private `shout`; the linker renames module-level names, so they cannot
  collide.
- Reaching for a name a module does not export is a compile error with the line it happened on:
  `text has no export called shout at line 2`.
- Importing the same module twice shares one copy, so its state is shared.
- Circular imports and two modules with the same name are refused with a message that says which.

`use "file.moss";` still works as textual inclusion for tiny helpers, but modules are the way to write a
library.

## Packages

A project is configured in a moss file. `moss init` writes `moss.manifest.moss`, which sets one map:

```
let project = {
  name: "app",
  version: "0.1.0",
  dependencies: {
    "shamilhabeebnelli/moss-text-kit": "v1.0.0"
  }
};
```

A plain `moss.json` is still read if there is no moss manifest, so projects made before this keep
working.

`moss init myapp` writes that file for you. Then:

```
moss get
```

`moss get` downloads each dependency from GitHub at that tag, unpacks it into `moss_modules/owner/repo/`,
and writes `moss.lock` with the resolved ref and a sha256 of the tarball. There is no registry: a
package is a GitHub repository with a tag.

```
import "pkg:shamilhabeebnelli/moss-text-kit/lib/slug" as slug;
print(slug.slugify("Hello, World!"));
```

That package exists: https://github.com/shamilhabeebnelli/moss-text-kit

## Libraries

`use "lib/text.moss";` pulls a file in at compile time, once, with paths relative to the file that asked
for it. A library is an ordinary moss file full of functions; there is nothing to register and no build
step.

```
use "lib/text.moss";
use "lib/lists.moss";

print(titlecase("the quick brown fox"));
print(unique([3, 1, 3, 2, 1]));
```

Eight libraries ship in `lib/`: `text.moss`, `lists.moss`, `numbers.moss`, `dates.moss`,
`validate.moss`, `result.moss`, `check.moss` (testing moss in moss) and `web.moss`, the framework: `router()`, `get()`, `post()`,
`dispatch()`, `respond()` and `serve_routes()`. `examples/libraries.moss` and `examples/routed_app.moss`
use them.

A routed application is a route table and a set of handler functions:

```
use "lib/web.moss";

let routes = router();
get(routes, "/", home);
get(routes, "/hello", hello);
serve_routes(8080, routes);
```

`dispatch` matches on method and path, calls the handler, and `respond` turns a missing route into a 404
instead of a crash.

`use` needs a file system, so it works from the command line and not in the playground; the playground
says so plainly instead of failing quietly.

## Errors as values

A failure is a value, not a jump. `ok(value)` and `err("message")` build a result; `?` hands the error
back to the caller and stops working on the current function:

```
fn parse_age(text: string) -> result<number> {
  if (len(text) == 0) {
    return err("age is required");
  }
  return parse_number(text);           // gives back err("... is not a number")
}

fn adult_age(text: string) -> result<number> {
  let age = parse_age(text)?;          // gives back the error instead of continuing
  if (age < 18) {
    return err("too young");
  }
  return ok(age);
}

print(is_err(adult_age("nope")));      // true
print(error_of(adult_age("nope")));    // "nope" is not a number
print(error_of(adult_age("12")));      // too young
print(unwrap(adult_age("30")));        // 30
```

`ok`, `err`, `is_ok`, `is_err`, `unwrap`, `unwrap_or`, `error_of` and `parse_number` are builtins.
`num("x")` still stops the program, because a bad conversion is a bug; `parse_number("x")` gives back
`err("\"x\" is not a number")` instead, for text that came from a user or a file. `lib/result.moss` adds
`map`, `map_err`, `collect` and `first_error` for working over several results at once.

The checker enforces the parts that can be enforced without running the program:

- `?` is refused inside a function whose return type is not a result, with the line number.
- `?` on something that is not a result is refused.
- `result<number>` is a type like any other: returning `ok("x")` from a function declared
  `-> result<number>` is an error before the program runs.
- A function that declares a return type and never returns is refused.

What it cannot do: there are no exceptions, no `try`, no exhaustiveness checking (nothing forces you to
handle both sides of a result), and `unwrap` on an error still stops the program with the message and a
line. A result is only typed where the code annotates it, so an unannotated function that returns
`err(...)` is `result<any>` and the checker says nothing about it.

## A web program

`examples/webapp.moss` is a working site: routes, a layout function, a counter, JSON at `/api`, and a 404.

```
fn handle(req) {
  if (req.path == "/") { return html("<h1>home</h1>"); }
  if (req.path == "/greet") { return html("<p>hello, " + query(req, "name", "stranger") + "</p>"); }
  if (req.path == "/api") { return json({ok: true}); }
  return status(404, text("not found"));
}

serve(8080, handle);
```

```
node bin/moss.js --serve examples/webapp.moss
```

A handler receives a map with `method`, `path`, `query`, `headers` and `body`, and returns a map with
`status`, `body` and `type`. `text`, `html`, `json`, `status` and `redirect` build those maps so handlers
stay readable.

## Memory

Lists, maps, closures and scopes live on a heap the interpreter keeps itself (`src/heap.js`). It is a
mark and sweep collector: marking starts at the globals, the open scopes, every call frame and the
operand stack, follows lists, maps, scopes and closures, and the sweep clears the storage of everything
it cannot reach.

```
let i = 0;
while (i < 50000) {
  let row = {index: i, values: [i, i + 1, i + 2]};
  i = i + 1;
}
print(heap_stats().live);      // a couple of thousand, not fifty thousand
```

It collects by itself once 4000 objects have been allocated since the last pass. `gc()` runs a pass now
and returns how many objects are still alive; `heap_stats()` gives `live`, `allocated` and
`collections`. `examples/memory.moss` prints all three, and the suite checks that a loop dropping twenty
thousand lists ends with fewer than forty objects alive.

A handler handed to `serve()` is pinned, because the server holds it after the program stops.

## Concurrency

`--serve` runs a pool of workers, four by default, and `--workers N` sets how many. A request goes to a
worker that is free; if every worker is busy it waits in a queue. A handler that takes 300ms therefore
holds up its own worker and nobody else's.

```
node bin/moss.js --serve examples/concurrent.moss --workers 4
```

`examples/concurrent.moss` has a `/slow` route that sleeps 300ms and a `/fast` one that does not; with
two workers, `/fast` answers in a few milliseconds while `/slow` is still asleep. With `--workers 1` the
second request waits, and the tests check both cases.

The model is plain and worth saying exactly: each worker is its own process-wide interpreter with its own
heap, its own copy of the program's globals and its own module state. Workers do not share lists, maps or
counters, and there are no locks because there is nothing to lock. A counter kept in a global counts per
worker, not across them. If a worker dies the pool starts a new one; the request that was running on it
fails with a 500. `sleep(milliseconds)` blocks the worker it runs on, which is what makes a slow handler
slow.

## Talking to the web

`http_get(url, headers)` and `http_post(url, body, headers)` make a request over HTTPS and give back a
result: `ok({status, body, headers})` or `err("message")`. `parse_json` turns a body into a value without
throwing, and `env(name)` reads an environment variable so a token does not have to sit in the source.

```
let answer = http_get("https://example.com/", nil);
if (is_ok(answer)) {
  let reply = unwrap(answer);
  print(reply.status);
  print(reply.body);
}
```

`examples/http.moss` does a GET and a POST against the live web. `lib/telegram.moss` is built on it: a
Telegram client with `getUpdates`, `sendMessage` and a command handler, and
`examples/telegram_bot.moss` runs it as a long polling bot.

Two things to know: the call blocks until the answer is back, which is fine inside a server because it
only blocks that worker, and each call starts a helper process, so there are a few tens of
milliseconds of overhead per request. Redirects are not followed, there are no cookies and no connection
reuse, and the only timeout is the default 65 seconds.

## Two engines

There are two implementations of the language in this repository. `src/` is the reference, in
JavaScript, and it is the one with modules, the checker, results, the collector, the worker pool and the
HTTP client. `rust/` is a Rust engine with its own lexer, parser and interpreter; `cargo build --release
--manifest-path rust/Cargo.toml` builds it, and `node --test test/rust.test.js` runs the same programs
through both and refuses to pass unless they print the same thing. The Rust engine has modules, imports,
result values, `?`, a type checker and its own collector now; it does not yet have the worker pool, HTTP or
the Telegram client, and the parity test names what it skips. The Rust checker refuses the same programs the
reference checker refuses, with the same reasons, though not yet with the line number.

## Speed, measured

`node bench/run.js` runs the same five programs - a counting loop, recursive fib, building a list,
building a string, building a map - in moss on Node, in moss on Rust, in Python, Node and Ruby, takes the
best of three runs, checks that every engine prints the same answer, and writes `bench/RESULTS.md`.

Numbers from a 2-core Xeon container, 17 December 2026:

| task | moss on node | moss on rust | python | node |
| --- | --- | --- | --- | --- |
| sum_loop | 1.88s | 0.48s | 0.32s | 0.03s |
| fib | 0.16s | 0.02s | 0.02s | 0.02s |
| list_push | 0.69s | 0.04s | 0.03s | 0.03s |
| string_build | 0.07s | 0.00s | 0.01s | 0.02s |
| map_build | 0.47s | 0.07s | 0.06s | 0.06s |

Ruby was not installed on that machine, so it is left out; the runner prints it when it is there.

Read honestly: the Rust engine is already faster than Python on one task and within about two times on
three more, and the Node engine is three to twenty times behind Python. Neither is close to C or C++, and
a language that runs through a VM will not equal hand-written Rust on real programs. What is realistic is
a Rust engine that clearly beats Python, and then closes as much of the remaining gap as the design
allows.

What was changed against the measurement, and what was thrown away because it measured worse, is recorded
in the commits and in `bench/RESULTS.md` history: the Node interpreter lost a per-instruction allocation
and a per-step method call; a numeric opcode table was tried and removed for being 50% slower on
`sum_loop`; the Rust map started as a vector of pairs and became a vector plus an index, which took
`map_build` from 23s to 0.10s; the Rust name lookup stopped probing each scope twice, which took
`sum_loop` from 1.06s to 0.85s; the Rust engine got a collector that breaks cycles, which took a program
building half a million self-referencing maps from 298 MB of memory to 4.6 MB; and then names were resolved to a scope depth and a slot number
instead of being looked up by name at runtime, which took it from 0.85s to 0.48s. That last change is why
`while` and `if` bodies now get their own scope in the Rust engine, which the resolver and the machine
have to agree on.

## How it works

1. `src/lexer.js` - characters to tokens, with line and column on every token, comments, escapes and
   two-character operators.
2. `src/parser.js` - tokens to a syntax tree with precedence climbing for binary operators, right
   associative assignment, and statements for `let`, `fn`, `if`, `while`, `for`, `return`, `break`,
   `continue`.
3. `src/checker.js` - reads the whole program before anything runs and refuses the mistakes that can be
   found without running it: a name that does not exist, a call with the wrong number of arguments, a
   `return` outside a function, a type that does not match an annotation, `?` outside a function that
   returns a result. It also warns when an untyped function never returns a value, since that silently
   becomes nil at the call site.
4. `src/compiler.js` - syntax tree to bytecode. Control flow becomes jumps, `for` loops are compiled to
   a counted loop over hidden variables, `and`/`or` short circuit with jumps, and every instruction
   carries the line it came from.
5. `src/vm.js` - a stack machine with call frames, lexical environments and closures. It has a step
   limit so a runaway program stops instead of freezing the page.
6. `src/heap.js` - the mark and sweep collector described above. The machine collects at the top of the
   instruction loop, where every live value is reachable from a root.
7. `src/server.js` and `src/server-worker.js` - the worker pool behind `--serve`, and the worker that
   loads the program and runs one handler call at a time.
8. `src/http.js` and `src/http-call.js` - the outbound HTTP client: a blocking call that hands the
   request to a helper process, so a synchronous language can still speak TLS.
9. `playground/` - the browser page. Same modules, no build step.

## Read the guide

`GUIDE.md` is the language tour, the standard library reference, the library list, the framework
walkthrough and how to test moss in moss.

## Run it

```
node --test test/*.test.js
node bin/moss.js examples/fizzbuzz.moss
node bin/moss.js            # repl
```

## Tooling

`moss fmt` rewrites a file into the one layout the language uses: two spaces a level, one statement a
line, spaces around operators, and parentheses only where precedence needs them. It works on the parsed
program, not on the text, so it cannot break a program: every `.moss` file in this repository is checked
by a test that formats it and asserts the program that comes back out is the same tree, and that a
second pass changes nothing. `--check` reports files that would change and exits 1, which is what a CI
step wants. `--stdout` prints instead of writing, so it can sit in a pipe.

```
moss fmt examples/fizzbuzz.moss
moss fmt --check examples/*.moss
moss fmt --stdout examples/fizzbuzz.moss > tidy.moss
```

`moss test` runs the test cases in a program. A case is a `test()` call with a name and a function, and
inside it `assert_equal` compares by value (lists and maps included) and `assert_true` takes a condition.
A failing case prints what it expected and what it got, the cases after it still run, and the command
exits 1. Files ending in `_test.moss` are found on their own, or point it at a directory.

```
moss test
moss test examples/tests
```

```
test("sorting a list keeps every item once", fn () {
  assert_equal(sort([3, 1, 2]), [1, 2, 3]);
});
```

`moss lint` reads a program without running it and complains about the things a type checker does not:
a `let` that is never read, a name that hides an outer one, two declarations of the same name in one
block, and a line sitting after a `return` that can never run. Warnings never fail the command unless
`--strict` is passed, so it can be used while writing. Parameters and loop variables are not reported:
the signature is often not yours to change.

```
moss lint examples
moss lint --strict lib/text.moss
```

`moss trace` shows what the machine actually did: one line per instruction, with the source line it came
from, so a wrong value can be followed back to the step that made it. It stops after 200 steps unless
told otherwise. With `--profile` it runs the whole program and reports how many steps each line cost,
hottest first, which is how you find the loop that is doing the work.

```
moss trace examples/fizzbuzz.moss
moss trace --steps 50 examples/fizzbuzz.moss
moss trace --profile --top 5 examples/fizzbuzz.moss
```

`moss check` compiles a program and stops, without running it, so types, names and modules are all
checked and the answer is a line saying it is clean or the error with its line number. That is the
command to put in front of a commit.

## Tests

These tests are the point:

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
- **The standard library**: JSON round trips, number and string helpers, list sorting and summing, and
  each helper failing with its own message when handed the wrong type.
- **Types**: a wrong argument, initializer, return, list item, map value and function value all refused
  with the line, inference filling in what is not annotated, `any` working as the escape hatch, and
  unannotated code staying dynamic rather than being rejected.
- **Modules**: private names kept private, two modules with the same private name not colliding, a
  private name reached from outside refused before running, one copy shared by two imports, circular
  imports and duplicate module names refused, and `use` still working.
- **Packages**: the tar reader, a download unpacked into `moss_modules/` with a lockfile and a sha256, a
  404 reported as an error rather than an empty directory, and `pkg:` paths resolving inside
  `moss_modules`.
- **The framework**: the router library dispatching by method and path, and a missing route answering
  with a 404 rather than an error.
- **The test runner**: a passing file, a failing case naming both values, a failure not stopping the cases
  after it, a file with no cases reported as empty instead of passing, and `test()` outside `moss test`
  saying so rather than doing nothing.
- **The linter**: an unused `let` named with its line, reads and assignments both counting as use, an
  underscore name and a loop variable left alone, shadowing reported on the inner line, code after a
  `return` reported as unreachable, a duplicate declaration caught, a closure keeping an outer variable
  used, and the standard library linting clean.
- **The trace**: a trace that stops at its limit and says so, a short program that finishes before it, every
  step carrying a line and an instruction, a loop line visited more than once, and a profile whose hottest
  line really is the most executed one.
- **The formatter**: every `.moss` file in the repo formatted and compared as a program tree, a second
  pass changing nothing, precedence parentheses added only where they are needed, and a deliberately
  messy file coming out in the canonical layout.
- **The lexer written in moss**: the same tokens as the reference lexer on every `.moss` file in
  `examples`, `lib` and `selfhost`, the same refusal of a bad character and of an unterminated string, and awkward input (shebang,
  comments, both quote styles, escapes, `.5`, `12.25`, `..`) surviving the trip.
- **The example service**: started for real, then every route checked, including a note created through
  a POST, an unknown id answering 404, a body that is not JSON answering 400, a note without text
  answering 400, and a route that does not exist answering 404.
- **The web layer**: a real HTTP test that spawns the server, fetches `/`, a query string, a JSON
  endpoint with its status code, and a 404, plus a program that never calls `serve` exiting with a
  message instead of hanging.

Two bugs the tests caught, worth naming because they are the kind that hide:

1. `break` jumped to an unpatched instruction address, which meant a null target and an infinite loop.
2. `continue` in a `for` loop jumped back to the condition and skipped the increment, so the loop never
   advanced. It now jumps to the increment, and unwinds any scopes it is leaving on the way.
3. The counter increment at the end of a `for` loop left its value on the stack instead of dropping it,
   so every iteration leaked one slot and a call inside a loop eventually called a number. Found by a
   library test, fixed with a pop.

## A service you can run

`examples/service.moss` is a whole little service in about sixty lines: a page listing notes, a JSON list,
a POST that creates one, a lookup by id, and a health check. Every failure is a status code with a JSON
message, never a crash.

```
node bin/moss.js --serve examples/service.moss --workers 1
curl -s localhost:8260/health
curl -s -X POST -d '{"text":"buy milk"}' localhost:8260/notes
curl -s "localhost:8260/note?id=1"
```

`test/service.test.js` starts it and checks every route, including the two 400s and the 404.

## The compiler in moss

The lexer, the parser, the type checker, the module loader and the code generator are written in moss.
The lexer turns text into tokens with line and column numbers. The parser turns those tokens into
trees. The checker infers types where nothing is annotated and refuses a program whose types do not
fit. The loader reads a file and everything it imports, names the modules, inlines `use`, and refuses
a circular import, a duplicate module name and a private name reached through an import. The compiler
turns the checked trees into the bytecode the virtual machine runs. None of the commands runs the input
program. Each writes one JSON record per file.

```sh
git clone --branch selfhost-bootstrap https://github.com/shamilhabeebnelli/moss.git
cd moss
node bin/moss.js selfhost/tokenize.moss examples/fizzbuzz.moss
node bin/moss.js selfhost/parse.moss examples/fizzbuzz.moss selfhost/parser.moss
node bin/moss.js selfhost/check.moss examples/fizzbuzz.moss lib/check.moss
node bin/moss.js selfhost/compile.moss examples/results.moss
```

The compiler writes `file` and `bytecode`; the others write `ast`, `warnings` or `error`. To run what
moss compiled, hand the record to the same machine the reference compiler uses:

```sh
node bin/moss.js selfhost/compile.moss examples/results.moss > /tmp/results.json
node bin/moss.js bytecode /tmp/results.json
```

`moss bytecode` accepts either the record the compiler writes or a bare bytecode object. A compiled
program is bytecode, not source, so that is the command that runs it. To run the focused tests:

```sh
node --test test/selfhost-lexer.test.js test/selfhost-parser.test.js test/selfhost-checker.test.js test/selfhost-compiler.test.js test/selfhost-bootstrap.test.js
```

The tests compare tokens, trees, warnings, error messages and bytecode with the JavaScript reference
across every source in the repository, the front end's own files included, plus crafted programs for
each error the checker can raise and for closures, results, loops, maps and lambdas. With the Rust
engine built, two fixtures run the lexer and parser there. The command wrappers still use the
JavaScript CLI for `read_file`, `args` and JSON output.

The compiler covers what the language has: every statement and expression, scope entry and exit, the
jumps `if`, `while` and `for` need, `break` and `continue` with the right number of scopes unwound, `?`
as `TRY`, closures, and the hidden names a `for` loop binds. The loader matches the JavaScript one
step for step: a module's name comes from its `module` line or its file name, imports resolve against
the importing file, `use` is inlined once, an export becomes `module$name` in the constant pool, and an
import alias is built as a map of the names that module exports. Its output is identical to the
reference compiler's, not merely equivalent: for all 63 program files in the repository, the
manifest aside, the instruction list, the constant table and the line table match, and the programs
that print run to the same output byte for byte. A function's `constants` field is left out of the JSON because every
function in a file shares the file's constant table and the machine already falls back to it; leaving
it in would make the output a cycle instead of a tree.

Two gaps are deliberate and stated rather than hidden. A `pkg:` import is refused with a reason,
because resolving packages needs the manifest and `moss_modules/`, which is a separate stage. And a
missing imported file stops with the host's `read_file` error rather than the loader's own sentence,
because the moss side cannot catch that failure: `read_file` raises instead of returning a result.

A function type used as a parameter type, `fn(number) -> number`, still breaks the parameter split in
both checkers, the reference one included, so such a function reports the wrong arity. That is a
reference bug this work found and has not yet fixed.

Parsing `selfhost/parser.moss` exposed a collector bug: once the live heap hit its original threshold,
the VM collected on nearly every instruction. The next threshold now grows with the live set and
shrinks again when the live set does. The parser also caught a formatter bug: quoted keyword keys such
as `"or"` must stay quoted. Checking in moss caught a third mismatch: the lexer said
`unexpected character @` where the reference quotes the character. Compiling in moss caught two more:
a statement's trailing `POP` carried no line where the reference uses zero, and a `for` over a list
must still consume the hidden `range` name first. Loading modules in moss caught a language rule worth
knowing: `module` is a keyword, so it cannot be a parameter name or a field name. There are tests for
the fixes.

### The compiler compiles itself

The compiler in moss can compile its own source. The result is a compiler written in bytecode, and it
reaches a fixed point: compiling the compiler with the compiler it built produces the same bytes.

```sh
node bin/moss.js selfhost/compile.moss selfhost/compile.moss > /tmp/stage0.json
node bin/moss.js bytecode /tmp/stage0.json selfhost/compile.moss > /tmp/stage1.json
node bin/moss.js bytecode /tmp/stage1.json selfhost/compile.moss > /tmp/stage2.json
cmp /tmp/stage0.json /tmp/stage1.json && cmp /tmp/stage1.json /tmp/stage2.json && echo fixed point
```

All three files are 267,705 bytes and identical. The second command is the interesting one: it runs a
compiler that exists only as bytecode, produced by moss, and that compiler reads the compiler's own
sources, loads their modules, checks them and writes their bytecode. The tests go further than the
demo: the compiler built by itself compiles all 63 program files in the repository to bytecode
identical to the reference compiler's, prints the same output when those programs run, and refuses
what the reference refuses in the same words.

What this does not prove. The bytecode still runs on the JavaScript virtual machine, so JavaScript is
still required to run moss; a bootstrap that needs no JavaScript means the Rust engine running the
same bytecode, which is the next stage. And the compiler built by itself is not faster or smaller
than the reference one: it is the same compiler, reached from moss instead of from JavaScript.


## Bytes

A `bytes` value is octets, one to one, and it is the only thing in the language that can hold binary
data. Text is a string, and a string that has been through UTF-8 cannot carry `0xFF` on its own, which
is why an uploaded PDF used to arrive corrupted and why a ZIP could not be written at all.

```moss
let header = bytes_from_codes([80, 75, 3, 4]);
print bytes_len(header);
print bytes_codes(header);
print base64_encode(header);
let answer = http_post_bytes("https://example.com/upload", {"content-type": "application/zip"}, header);
print unwrap(answer).status;
print bytes_codes(unwrap(answer).body);
```

`examples/zip_bytes.moss` builds a real ZIP in moss, with a correct CRC32 per entry, and posts it with
`http_post_bytes`; `test/bytes.test.js` opens what comes back with Python's `zipfile` and checks the
contents. What bytes can do: hold any octet, slice, join, compare, count, convert to and from UTF-8 text,
base64 encode and decode, and travel over HTTP in both directions without being decoded as text. What
they cannot do: `json_stringify` refuses them, because JSON has no bytes and a base64 string inside JSON
is a decision the program should make itself; there is no streaming read or write of a bytes value to a
file; and the Rust engine does not have bytes yet, so a program that uses them runs on the JavaScript
engine only.

## The specification

`SPEC.md` is the language reference: the tokens, the grammar with its precedence table, the values and
their types, every statement, functions and closures, modules and packages, errors as values, the
collector, the server, the built-ins, the tooling commands and the versioning rule. Where it and the
code disagree, the code is right and the spec is the bug.

## Where it does badly, stated plainly

- **Name lookup walks the environment chain at runtime.** A real compiler resolves each name to a slot
  at compile time; this one looks the name up through parent scopes on every access. Correct, and
  slower than it needs to be.
- **The type system is not complete.** There are no generics beyond `list<T>` and `map<T>`, no unions,
  no narrowing, no structural records, and no inference across module boundaries: an imported module is
  a `map<any>`, so a typed function inside a package is not checked at the call site in another module.
  Branches that assign different types to the same variable settle to `any` rather than an error.
- **Numbers are JavaScript doubles.** `0.1 + 0.2` is not `0.3`, and there are no integers.
- **Error handling is values plus `?`, nothing more.** No exceptions, no `try`, no exhaustiveness
  checking, and a runtime error still stops the program with a line number. `unwrap` on an error is a
  controlled crash, not a recoverable one.
- **Packages have no transitive dependencies.** `moss get` fetches what the top-level `moss.json` names
  and stops: if a package depends on another package, nothing installs it. There are no version ranges
  either, only an exact ref, and no registry beyond GitHub itself.
- **`use` is still textual inclusion.** It is kept for tiny helpers and because existing examples use
  it; modules are the real answer.
- **No separate compilation.** Every module is re-linked and re-compiled on each run, and the linker
  works by renaming module-level names, which is honest but not what a production compiler would do.
- **The server is a pool of separate interpreters, not shared-memory threads.** Four workers by default,
  each with its own copy of the program and its own heap, so a global counter is not shared and there is
  no way to pass a live list from one request to another worker. No `await` or async in the language, no
  streaming, no TLS yet, no cookies, no sessions, no uploads beyond a request body read into memory, and
  no outbound HTTP client at all.
- **Recursion is limited by the host stack.** Deep recursion fails with a JavaScript stack overflow
  rather than a moss error.
- **The collector is mark and sweep, not an allocator.** It tracks lists, maps, closures and scopes and
  frees them deterministically, but it does not move or compact objects, and strings and bytecode are
  left to the host. There are no weak references and no finalisers.
- **The step limit is a blunt instrument.** A program that legitimately needs more than two million
  instructions in the playground is stopped.
- **No optimisations.** No constant folding, no dead code elimination, no inlining.

## Licence

GPL-3.0-or-later for the whole thing, LGPL-3.0-or-later for the reusable pieces (`lexer.js`,
`parser.js`, `compiler.js`, `vm.js`) so they can be lifted into another project. See `LICENSE` and
`LICENSE.LGPL`. No MIT.
