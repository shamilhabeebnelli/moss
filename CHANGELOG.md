# Changes

## Unreleased

**The front end in moss gets a checker**

- `selfhost/checker.moss` is the type checker written in moss: annotated parameters, returns and
  bindings, call arity, list and map item types, member and index assignment, comparison and
  arithmetic operands, `any`, inference from returned values, closures, `?` propagation and the
  never-returns warning. `selfhost/check.moss` checks files from the command line and writes one
  JSON record each, `{file, warnings}` or `{file, error}`.
- The checker agrees with the JavaScript reference on every source in the repo and on crafted
  programs for each error it can raise. An `import ... as` name is bound to `map<any>`, the type the
  module loader gives it, so a module body checks without the loader.
- The moss lexer now quotes a bad character the way the reference does: `unexpected character "@"`.

## 1.1.0

First tagged release.

**The language**

- Modules: `module`, `export`, `import ... as`, `use`. Private names stay private, one copy of a module
  is shared by every import, and a circular import is refused with the cycle named.
- Packages: a manifest written in moss (`moss.manifest.moss`), `moss get` pulling dependencies from
  GitHub into `moss_modules/` with a lockfile and a sha256 per package, and `pkg:` paths.
- Types: a static checker with inference, `any` as the escape hatch, function, list, map and result
  types, and errors that name their line.
- Errors as values: `ok`, `err`, `result<T>`, `?` propagation, `unwrap`, `unwrap_or`, `error_of`,
  `is_ok`, `is_err`, `parse_number`.
- Memory: a mark and sweep collector that frees cycles, `gc()` and `heap_stats()`.
- Concurrency: `serve()` behind a worker pool, `--workers N`, `sleep(ms)`.
- Talking to the web: `http_get`, `http_post`, `parse_json`, `env`, with a working Telegram client and
  bot built on them.

**Two engines**

- A bytecode VM in JavaScript as the reference, and a Rust engine with the same lexer, parser, checker,
  resolver, VM and collector. The parity tests run the same programs through both and compare output.
- The Rust engine builds to WebAssembly for the playground.

**Tooling**

- `moss fmt` (with `--check` and `--stdout`), `moss check`, `moss lint` (with `--strict`), `moss test`,
  `moss trace` (with `--profile`), `moss get`, `moss init`, and a repl.
- A test runner in the language itself: `test("name", fn () { ... })` with `assert_equal` and
  `assert_true`.

**Documents**

- `SPEC.md`, the language specification.
- `GUIDE.md`, the tutorial.
- `DEPLOY.md`, how the bot runs on a host that stays up.

199 tests.

## 0.1.0

The first working interpreter: a lexer, a parser, a bytecode compiler, a VM, closures, lists, maps,
strings, numbers, loops, and the standard library.
