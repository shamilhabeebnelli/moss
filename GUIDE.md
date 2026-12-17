# The moss guide

moss is a small language you can learn in an afternoon and read in a sitting. This guide covers the
language, the standard library, the libraries that ship with it, and the web framework.

## Running a program

```
node bin/moss.js program.moss
node bin/moss.js               # a repl, one line at a time
node bin/moss.js --serve app.moss
```

Or open the playground and run in the browser.

## Values

Numbers, strings, booleans, `nil`, lists, maps and functions. There are no classes, no structs and no
separate integer type: numbers are doubles.

```
let n = 42;
let half = 3.5;
let greeting = "hello";
let ready = true;
let nothing = nil;
let items = [1, 2, 3];
let person = {name: "ada", year: 1815};
```

## Variables and scope

`let` declares, `=` assigns. Blocks create a scope, and inner declarations shadow outer ones.

```
let x = 1;
{
  let x = 2;
  print(x);
}
print(x);
```

## Control flow

```
if (n > 10) { print("big"); } else if (n > 5) { print("middle"); } else { print("small"); }

while (n > 0) { n = n - 1; }

for (i in 0..10) { print(i); }          // 0 to 9
for (item in items) { print(item); }    // every item

for (i in 0..10) {
  if (i == 3) { continue; }
  if (i == 8) { break; }
  print(i);
}
```

`and`, `or`, `not` short circuit. `true`, `false` and `nil` are values, and only `false` and `nil` are
falsy.

## Functions

```
fn add(a, b) { return a + b; }

let double = fn(n) { return n * 2; };

fn counter(start) {
  let n = start;
  return fn() {
    n = n + 1;
    return n;
  };
}
```

Functions are values, so they go in lists and maps and come back out:

```
let handlers = {home: homePage, about: aboutPage};
handlers["home"](req);
```

A function without a `return` gives back `nil`, and the checker warns you when that is probably a
mistake.

## Checking before it runs

Before anything executes, moss reads the whole program and refuses:

- a name that does not exist
- a call with the wrong number of arguments, when it can see the function
- a `return` outside a function

Each one names the line. Runtime errors name the line too:

```
let x = 1;
let y = x + nil;      // moss: cannot add a number and a nil at line 2
```

## The standard library

| Area | Functions |
| --- | --- |
| text | `len` `str` `split` `join` `upper` `lower` `trim` `contains` `replace` `slice` |
| numbers | `num` `abs` `floor` `ceil` `round` `sqrt` `min` `max` |
| lists and maps | `push` `pop` `keys` `has` `sort` `reverse` `sum` `type` |
| data | `json_parse` `json_stringify` |
| web | `serve` `text` `html` `json` `status` `redirect` `query` |
| misc | `print` `clock` |

## Types

Types are optional and enforced where written.

```
fn add(a: number, b: number) -> number { return a + b; }

let total: number = add(1, 2);
let names: list<string> = ["ada", "grace"];
let scores: map<number> = {ada: 3};
let format: fn(number) -> string = fn(n: number) -> string { return str(n); };
let anything: any = 42;
```

What is checked before the program runs: argument types at a call, the initializer of an annotated
`let`, the value of an annotated `return`, each item of a `list<T>` or `map<T>` literal, comparisons and
arithmetic between mismatched kinds, and function values against a `fn(...) -> ...` type.

What is not: unannotated code is dynamic and never rejected. That is deliberate - moss code written
before types existed keeps running - but it also means a function without annotations gets no checking
inside it beyond names and arity.

`any` is how you say "stop checking this". It is the only escape hatch, and nothing becomes `any`
silently in a typed position.

## Modules

A file can be a module. Declare its name, export what should be visible, and everything else stays
private:

```
module text;

fn shout(inner) { return upper(inner) + "!"; }

export fn title(text) { return shout(text); }
export let version = 1;
```

```
import "lib/text.moss" as text;
import "lib/lists.moss";

print(text.title("hello"));
print(lists.unique([1, 1, 2]));
```

Two modules can each have a private `shout` without a collision. Asking for something a module does not
export fails before the program runs, with the line.

## Packages

```
moss init myapp
```

```json
{
  "name": "myapp",
  "version": "0.1.0",
  "dependencies": { "shamilhabeebnelli/moss-text-kit": "v1.0.0" }
}
```

```
moss get
```

Packages come from GitHub tags, unpack into `moss_modules/owner/repo/`, and `moss.lock` records the ref
and a sha256. Import them by package path:

```
import "pkg:shamilhabeebnelli/moss-text-kit/lib/slug" as slug;
print(slug.slugify("Hello, World!"));
```

## Older libraries, still supported

`use "lib/text.moss";` pastes a file in at compile time, once, with paths relative to the file that asked
for it. It is kept for small helpers; modules are the way to write a library now.

```
use "lib/text.moss";
print(titlecase("the quick brown fox"));
```

What ships in `lib/`:

- `text.moss` - `repeat`, `titlecase`, `count_words`
- `lists.moss` - `contains_item`, `unique`, `max_of`
- `numbers.moss` - `round_to`, `with_thousands`, `percent`, `clamp`
- `dates.moss` - `format_date`, `format_time`, `weekday`, `days_from_civil`, `civil_from_days`
- `validate.moss` - `is_empty`, `is_number_text`, `looks_like_email`, `required`, `problems`
- `check.moss` - `new_report`, `assert_equal`, `assert_true`, `summary`
- `web.moss` - the framework

## The web framework

```
use "lib/web.moss";

fn home(req) { return html("<h1>home</h1>"); }
fn greet(req) { return html("<p>hello, " + query(req, "name", "stranger") + "</p>"); }

let routes = router();
get(routes, "/", home);
get(routes, "/greet", greet);
serve_routes(8080, routes);
```

A handler receives a map with `method`, `path`, `query`, `headers` and `body`, and returns a map with
`status`, `body` and `type`. `text`, `html`, `json`, `status` and `redirect` build those maps. A path
with no route answers 404 instead of crashing.

```
node bin/moss.js --serve app.moss
```

## Testing moss in moss

`lib/check.moss` is small on purpose:

```
use "lib/check.moss";

let report = new_report();
assert_equal(report, "add", 2 + 2, 4);
assert_true(report, "string compare", "a" == "a");
print(summary(report));       // 2 checks passed
```

Run it with `node bin/moss.js tests.moss` and let the exit output be your test result.

## Errors as values

There is no `try` and no `throw`. A function that can fail says so by returning a result.

```
fn divide(top: number, bottom: number) -> result<number> {
  if (bottom == 0) {
    return err("cannot divide by zero");
  }
  return ok(top / bottom);
}

print(is_ok(divide(6, 3)));            // true
print(unwrap(divide(6, 3)));           // 2
print(error_of(divide(1, 0)));         // cannot divide by zero
print(unwrap_or(divide(1, 0), 0));     // 0
```

`?` after a call means: if this is an error, return it from the function I am in right now, otherwise
give me the value inside.

```
fn ratio(top: number, bottom: number) -> result<string> {
  let value = divide(top, bottom)?;
  return ok("ratio " + str(value));
}
```

The checker refuses `?` in a function that does not return a result, refuses `?` on a non-result, and
checks `result<T>` like any other type. `lib/result.moss` has `map`, `map_err`, `collect` and
`first_error`.

For text from outside the program, `parse_number` is the recoverable parse:

```
fn age_of(text: string) -> result<number> {
  let age = parse_number(text)?;
  if (age < 0) {
    return err("age cannot be negative");
  }
  return ok(age);
}

print(error_of(age_of("old")));       // "old" is not a number
print(unwrap(age_of("24")));          // 24
```

## Memory

The interpreter owns a heap for lists, maps, closures and scopes, and collects what the program drops.
There is nothing to free by hand.

```
let i = 0;
while (i < 10000) {
  let junk = [i, i];
  i = i + 1;
}
print(heap_stats().live);     // small, not ten thousand
print(gc());                  // collect now, and say what is still alive
```

Collection happens by itself every 4000 allocations and `gc()` forces a pass. A closure keeps what it
captured alive, a cycle that nothing outside points at is collected, and a handler passed to `serve()`
is pinned so the server can call it later.

## Concurrency

A served program runs on a pool of workers: four by default, `--workers N` to change it.

```
node bin/moss.js --serve app.moss --workers 8
```

Each worker loads the program once and then serves one request at a time. A request that arrives while
every worker is busy waits in a queue. That is the whole model: no threads you can share values between,
no locks, no `await`.

```
fn slow(req) {
  sleep(300);
  return text("slow done");
}
```

`sleep(milliseconds)` stops the worker it runs on, so a handler that sleeps is slow for whoever else is
queued behind it on that worker and invisible to the others. Globals are per worker: a visit counter
kept in a global counts visits to that worker, not to the server.

## Talking to the web

```
let answer = http_get("https://example.com/", nil);
if (is_err(answer)) {
  print("no: " + error_of(answer));
} else {
  let reply = unwrap(answer);
  print(reply.status);
  print(reply.body);
}

let posted = http_post("https://httpbin.org/post", json_stringify({hello: "moss"}), {"content-type": "application/json"});
```

`headers` is a map; pass `nil` for none. The result holds `status`, `body` and `headers`. `parse_json(text)`
gives a result too, so a bad body is an error rather than a crash. `env("NAME")` reads an environment
variable and gives `nil` when it is not set.

A call blocks until the answer arrives, so in a served program it blocks that worker and no other. Each
call also starts a small helper process, which costs a few tens of milliseconds; there are no redirects,
cookies or kept-alive connections.

`lib/telegram.moss` is a full worked example: `getUpdates`, `sendMessage`, and `reply_text` for commands.
`examples/telegram_bot.moss` runs it as a bot.

## What is not there

No exceptions, no exhaustiveness checking, no async, no shared-memory threads, no integer type, no
moving collector, no weak references. The README keeps the full list, including what it costs.
