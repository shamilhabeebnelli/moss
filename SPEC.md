# The moss language specification

This is the normative description of moss, version 1.1.0. Where this document and the implementation
disagree, the implementation is the bug: every claim here is checked by a program in this repository.

moss is a small-typed, dynamically-typed-at-heart language: you may annotate types, and when you do the
checker enforces them before the program runs; when you do not, the value is checked at the moment it is
used. Nothing is coerced silently.

## 1. Source

A program is UTF-8 text. Statements end with `;`. Blocks are braces. Newlines and spaces separate tokens
and are otherwise ignored. There are no comments: the language has none, by choice, so a file says only
what it does.

### 1.1 Tokens

- **Numbers**: digits, optionally with a decimal point (`12`, `3.5`). Every number is a 64-bit float.
- **Strings**: `"..."` or `'...'`, one line, with the escapes `\n`, `\t`, `\r`, `\0`, `\\`, `\"`, `\'`.
  An unknown escape is a lexer error, and so is an unterminated string.
- **Names**: a letter or `_`, then letters, digits or `_`.
- **Keywords**: `let fn return if else while for in true false nil and or not break continue print use
  module export import as`
- **Operators and punctuation**: `+ - * / % == != < <= > >= = && || ! ( ) [ ] { } , ; : . ? .. -> < >`

### 1.2 Lexical errors

An unexpected character, an unterminated string and an unknown escape each stop the program before it
runs, with the line and column.

## 2. Grammar

```
program      := statement*
statement    := module | use | import | export | let | fn | if | while | for
              | return | break | continue | print | block | expression ";"
module       := "module" name ";"
use          := "use" string ";"
import       := "import" string ("as" name)? ";"
export       := "export" (let | fn)
let          := "let" name (":" type)? ("=" expression)? ";"
fn           := "fn" name "(" params ")" ("->" type)? block
params       := (name (":" type)? ("," name (":" type)?)*)?
if           := "if" "(" expression ")" statement ("else" statement)?
while        := "while" "(" expression ")" statement
for          := "for" "(" name "in" expression (".." expression)? ")" statement
return       := "return" expression? ";"
break        := "break" ";"
continue     := "continue" ";"
print        := "print" expression ";"
block        := "{" statement* "}"

type         := name ("<" type ("," type)* ">")?
              | "fn" "(" type ("," type)* ")" "->" type

expression   := assignment
assignment   := binary ("=" assignment)?
binary       := unary (operator binary)*
unary        := ("-" | "!" | "not") unary | postfix
postfix      := primary ("(" args ")" | "[" expression "]" | "." name | "?")*
primary      := number | string | "true" | "false" | "nil" | name
              | lambda | "(" expression ")" | list | map
lambda       := "fn" "(" params ")" ("->" type)? block
list         := "[" (expression ("," expression)*)? "]"
map          := "{" (key ":" expression ("," key ":" expression)*)? "}"
key          := name | string
```

### 2.1 Precedence, tightest first

| Level | Operators | Associativity |
| --- | --- | --- |
| 1 | `()` `[]` `.` `?` | left |
| 2 | unary `-` `!` `not` | right |
| 3 | `*` `/` `%` | left |
| 4 | `+` `-` | left |
| 5 | `<` `<=` `>` `>=` | left |
| 6 | `==` `!=` | left |
| 7 | `and` `&&` | left |
| 8 | `or` `||` | left |
| 9 | `=` | right |

`&&` is `and`, `||` is `or`, and both short-circuit: the right side is not evaluated when the left
decides the answer.

## 3. Values

| Type | Written | Notes |
| --- | --- | --- |
| `number` | `12`, `3.5` | 64-bit float; `7 / 2` is `3.5` and `7 % 2` is `1` |
| `string` | `"moss"` | `+` joins two strings, and joins a string with anything else by converting the other side |
| `boolean` | `true`, `false` | |
| `nil` | `nil` | the absence of a value |
| `list<T>` | `[1, 2, 3]` | ordered, mutable, `+` concatenates |
| `map<T>` | `{ name: "moss" }` | keys are strings, values are all `T`, mutable |
| `result<T>` | `ok(1)`, `err("no")` | see section 7 |
| `bytes` | `bytes_from_codes([80, 75])` | octets, one to one; see section 3.1 |
| `fn(...)->T` | `fn (n: number) -> number { return n; }` | first-class, closes over its scope |
| `any` | | the escape hatch: no checking |

`type(x)` returns the type name of a value as a string.

### 3.1 Bytes

A `bytes` value is a sequence of octets, each one a whole number from 0 to 255, and it is the only value
that can carry arbitrary binary data: a `string` is text, and text that has been through UTF-8 cannot
hold `0xFF` on its own or a lone `0x80`. A bytes value has a length, can be sliced, joined and compared
for equality with `==`, and prints as `<bytes n>`. It is not a string and does not convert to one
silently.

| Builtin | Gives |
| --- | --- |
| `bytes_from_codes(list<number>)` | bytes from octets, refusing anything outside 0 to 255 |
| `bytes_codes(bytes)` | the octets as a `list<number>` |
| `bytes_len(bytes)` | the number of octets |
| `bytes_slice(bytes, start, end)` | the octets from `start` up to `end` |
| `bytes_join(list<bytes>)` | one bytes value holding every part in order |
| `bytes_from_text(string)` | the UTF-8 encoding of a string |
| `bytes_text(bytes)` | `result<string>`, and an error when the octets are not UTF-8 |
| `base64_encode(bytes)` | the base64 text of the octets |
| `base64_decode(string)` | `result<bytes>`, and an error when the text is not base64 |

`json_stringify` refuses a bytes value with an error instead of writing something that only looks like
it: encode with `base64_encode` first. `len` and `slice` also accept bytes.

`1 == "1"` is `false`: a number never equals a string, and there is no coercion in `==`.

## 4. Statements

- **`let`** declares a name in the current block. Declaring the same name again in the same block
  replaces it, and `moss lint` warns about it; declaring one in an inner block shadows the outer one, and
  the linter warns about that too. A `let` without a value is `nil`.
- **`print`** writes its value as a line to standard output, converted to text, and flushes.
- **`if`** takes a condition and one statement. Only `false` and `nil` are false; `0` and `""` are true.
- **`while`** repeats while its condition is true.
- **`for (x in list)`** walks the items of a list. **`for (x in a..b)`** counts from `a` up to but not
  including `b`. The loop variable lives in a scope of its own per iteration.
- **`return`** leaves the function with a value, or with `nil`.
- **`break`** leaves the nearest loop; **`continue`** goes to the next iteration. Inside a `for` counting
  loop, `continue` jumps to the increment, not to the condition, so the loop always advances.
- **A block** is a statement, so `{ ... }` can stand alone and introduces a scope.

## 5. Functions

`fn name(a, b) { ... }` declares a function. Parameters and the return type may be annotated. A function
without a `return` gives back `nil`, and the checker warns about it rather than surprising you later.

Functions are values: they can be passed, returned and stored. A `fn (...) { ... }` expression is a
lambda, and it captures the scope it was written in, by reference.

Calling a function with the wrong number of arguments is refused before the program runs. Calling a
value that is not a function fails at the call with a message naming the line.

## 6. Modules and packages

### 6.1 Modules

```
module geometry;

export fn area(w: number, h: number) -> number {
  return w * h;
}
```

- `module name;` names the file. Two files with the same module name are an error.
- `export` makes a `let` or a `fn` visible outside. Everything else is private, and two files may use the
  same private name without colliding.
- `import "path/to/file.moss" as geo;` brings a module in under a name, and `geo.area(1, 2)` calls it.
- `use "path/to/file.moss";` brings the exports straight into scope.
- A module is loaded once, however many times it is imported, and a circular import is refused with the
  cycle named.

### 6.2 Packages

A package is a git repository or tarball published with a manifest. The manifest is a moss program:

```
let project = {
  name: "moss",
  version: "1.1.0",
  dependencies: {}
};
```

`moss get` reads the manifest, downloads each dependency from GitHub, unpacks it into `moss_modules/`,
and writes a lockfile with a sha256 per package. A `pkg:` path resolves inside `moss_modules`, so
`use "pkg:lists";` reaches a downloaded package. A 404 is reported as an error, never as an empty
directory.

## 7. Errors as values

There are no exceptions to catch. A failure is a value:

```
let n = parse_number("12");   // ok(12) or err("...")
let good = unwrap(n);         // the value, or a runtime error naming the line
let safe = unwrap_or(n, 0);   // the value, or the fallback
```

- `ok(v)` and `err(message)` build a `result<T>`.
- `is_ok(r)` and `is_err(r)` ask which it is; `error_of(r)` reads the message.
- `value?` is the propagation operator: inside a function returning `result<T>`, an `err` returns early
  with that error, and an `ok` gives its value.

`lib/result.moss` adds `map`, `collect`, `first_error` and friends.

## 8. Memory

Values are managed by a mark and sweep collector in `src/heap.js`. It runs when the heap passes a
threshold and whenever a program calls `gc()`. `heap_stats()` returns a map with `live` and `collections`
counts. Cycles are collected: a map that holds itself is freed once nothing else holds it.

## 9. Concurrency

A program that calls `serve(port, handler)` can be run as a server:

```
node bin/moss.js --serve examples/concurrent.moss --workers 4
```

Work is handled by a pool of worker threads, so a slow request does not block the others. `sleep(ms)`
suspends the program. Without `--serve`, a program that calls `serve` says so and exits instead of
hanging.

## 10. Talking to the web

- `http_get(url, headers)` and `http_post(url, body, headers)` return `result<map<any>>` with `status`,
  `headers` and `body` as text. The default timeout is 65 seconds.
- `http_get_bytes(url, headers)` and `http_post_bytes(url, headers, bytes)` return `result<map<any>>`
  with `status`, `headers` and `body` as bytes, so a download or an upload is not decoded as text.
- `http_get_bytes_for(url, headers, timeout_ms)` and `http_post_bytes_for(url, headers, bytes,
  timeout_ms)` are the same with a time limit of the caller's choosing; the default is 65 seconds.
- `parse_json(text)` returns `result<any>`.
- `env(name)` reads an environment variable, or `nil` when it is not set.

Files, all returning results and none of them throwing:

- `read_file(path)` gives `result<string>`, the file as UTF-8 text.
- `write_file(path, text)` and `append_file(path, text)` give `result<nil>`.
- `read_bytes(path)` gives `result<bytes>`; `write_bytes(path, bytes)` and `append_bytes(path, bytes)`
  give `result<nil>`.
- `list_dir(path)` gives `result<list<string>>` with the names in the directory, sorted.
- `make_dir(path)` gives `result<nil>` and makes any parent the path needs.
- `remove_file(path)` gives `result<nil>`; a file that is not there is not an error.
- `rename_file(from, to)` gives `result<nil>` and fails when the source is gone.
- `file_size(path)` gives `result<number>`.
- A failure answers with the host's own message, such as `ENOENT: no such file or directory`, through
  `error_of`.

Compression, all returning results:

- `inflate(bytes)` gives `result<bytes>`, the plain bytes of a zlib stream or a raw deflate stream, with
  stored, fixed Huffman and dynamic Huffman blocks.
- `deflate(bytes)` gives `result<bytes>` with a zlib wrapper, and `deflate_raw(bytes)` gives a raw
  deflate stream, which is what a ZIP entry holds.

Other programs:

- `run(args, timeout_ms)` starts the program named in `args` with the rest of the list as its arguments,
  and gives `result<map<any>>` with `status`, `timed_out`, and `stdout` and `stderr` as bytes. A non-zero
  exit is data, not an error, and so is a program that runs past its limit: `status` is `-1` and
  `timed_out` is `true`. A program that is not there is an error value, read with `error_of`.

`lib/telegram.moss` is a working Telegram client built on those three, and `examples/telegram_bot.moss`
is a bot built on that.

## 11. The standard library

`lib/lists.moss`, `lib/numbers.moss`, `lib/text.moss`, `lib/validate.moss`, `lib/result.moss`,
`lib/dates.moss`, `lib/web.moss`, `lib/check.moss`, `lib/telegram.moss`. The built-in functions are the
ones listed in `src/checker.js`, which is the authority for their names and signatures.

## 12. Tooling

| Command | What it does |
| --- | --- |
| `moss file.moss` | runs a program |
| `moss` | a repl |
| `moss check file.moss` | compiles and type checks without running |
| `moss fmt file.moss` | rewrites a file into the canonical layout; `--check` fails if it would change, `--stdout` prints |
| `moss lint dir` | warns on unused `let`s, shadowed names, duplicates and unreachable lines; `--strict` makes warnings fail |
| `moss test dir` | runs every `*_test.moss` case, printing ok or the expected and actual values |
| `moss trace file.moss` | one line per instruction with its source line; `--profile` ranks lines by steps |
| `moss get` | downloads the packages in the manifest |
| `moss init` | writes a manifest |

## 13. Versioning

The version is semantic: the manifest's `version` and `package.json`'s `version` are the same number, a
change that breaks a program bumps the major number, a new feature bumps the minor number, and a fix
bumps the patch number. Releases are git tags named `v<version>`.

## 14. What is not in the language

- No comments, by choice.
- No classes or interfaces: maps and functions are the way to build things.
- No exceptions: failures are values.
- No implicit conversions between numbers and strings in arithmetic.
- No generics beyond the built-in `list<T>`, `map<T>` and `result<T>`.
