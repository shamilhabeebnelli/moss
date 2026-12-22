# Changes

## Unreleased

**Bytes**

- A `bytes` value carries arbitrary octets, one to one, which a string cannot: `bytes_from_codes`,
  `bytes_codes`, `bytes_len`, `bytes_slice`, `bytes_join`, `bytes_from_text`, `bytes_text`,
  `base64_encode` and `base64_decode`. `len` and `slice` accept bytes too, `==` compares them by
  octet, and `json_stringify` refuses them rather than pretending.
- `http_get_bytes` and `http_post_bytes` move bytes over HTTP in both directions without decoding them
  as text, so a binary download or upload survives intact.
- `examples/zip_bytes.moss` builds a real ZIP in moss with correct CRC32 values, and the tests open
  the result with Python's `zipfile`.
- The Rust engine does not have bytes yet; a program that uses them runs on the JavaScript engine.

**The compiler compiles itself**

- The compiler in moss compiles its own source, and the compiler it builds reaches a fixed point:
  compiling the compiler with the compiler it built produces identical bytes. All three stages are
  267,705 bytes, byte for byte the same.
- The compiler built by itself is a working compiler, not a stub: it compiles all 63 program files in
  the repository to bytecode identical to the reference compiler's, runs the compiled programs to the
  same output, and refuses what the reference refuses in the same words.
- The bytecode still runs on the JavaScript virtual machine, so a bootstrap that needs no JavaScript
  is the next stage, not this one.

**Imports in the moss compiler**

- `selfhost/modules.moss` is the module loader in moss: it reads an entry file and everything it
  imports, names each module from its `module` line or its file name, resolves imports against the
  importing file, inlines `use` once, and refuses a circular import, two modules with the same name,
  and a private name reached through an import, in the loader's own words.
- `selfhost/compiler.moss` compiles a whole graph now: exports become `module$name`, an import alias is
  built as a map of the exporting module's names, and the modules compile in load order into one
  bytecode. `selfhost/compile.moss` parses, loads, checks every module with its imports bound, then
  compiles.
- The output is identical to the reference for all 63 `.moss` files in the repository, the compiler's
  own sources included: instruction list, constant table and line table all match, and the programs
  that print run to the same output byte for byte.
- A `pkg:` import is refused with a reason; packages need the manifest and `moss_modules/`, which is
  its own stage. A missing imported file stops with the host's `read_file` error, because the moss side
  cannot catch a failing read.

**The compiler in moss**

- `selfhost/compiler.moss` turns the tree from the moss parser into the bytecode the reference VM runs:
  every statement and expression the language has, scope entry and exit, loop patching for `break` and
  `continue`, `?` as `TRY`, closures, and the hidden names a `for` loop needs. `selfhost/compile.moss`
  parses, checks, then compiles, and writes `{file, bytecode}` or `{file, error}`.
- `moss bytecode file.json` runs that JSON, so a program compiled by moss executes on the same VM as
  one compiled by the reference compiler.
- The bytecode is identical, not just equivalent: for every program in the repo that has no imports,
  and for crafted programs covering closures, results, loops, maps and lambdas, the code, the constant
  table and the line table match the reference compiler exactly, and the output matches byte for byte.
- A function's `constants` field is left out of the JSON, because every function in a file shares the
  file's constant table; the VM already falls back to the enclosing table. Leaving it in would make
  the output a cycle rather than a tree.
- An `import` is refused with a plain reason: linking belongs to the JavaScript loader, and the
  whole-graph pass is the next stage.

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
