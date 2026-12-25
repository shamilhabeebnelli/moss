# What the Rust engine cannot do yet

One place for the gaps, so the next stage starts from the truth rather than from the CHANGELOG. Everything
here is measured against the reference engine in `src/`, not against an ideal.

## Running a program

- `moss-rs program.moss` runs a source file through the tree-walking path, and that path does not have the
  host: no `read_file`, no `http_get`, no `base64_encode`, no `serve`. The way to run a program with the host
  is the bytecode the compiler writes:

  ```
  node bin/moss.js bytecode program.moss > program.json
  moss-rs --bytecode program.json
  ```

  This is the one gap that surprises people, because the source path looks like it should work.

## The server

- One port per program. A second `serve()` call is refused with a clear error rather than served.
- No TLS on the server side: `serve()` speaks plain http only. The client side does speak https.
- No streaming, no server-sent events, no websockets, and no request size or time limit: a handler that never
  returns holds its worker for ever.
- The pool is threads with a separate machine and heap each, so a global counter is not shared between them.

## Compression

- `inflate` reads all three block types and is complete.
- `deflate` and `deflate_raw` write fixed Huffman codes over a search of up to twenty-four earlier positions.
  That is a real compressor but a weaker one than zlib's dynamic Huffman: 245 bytes of repeated sentence come
  out at 152 against node's 125, and twenty kilobytes at 260 against 166. A dynamic Huffman writer is the
  next step, not a rewrite.

## The checker

- The Rust checker refuses the same programs the reference refuses, with the same reasons, but not yet with
  the line number in the message.

## Depth

- Recursion runs on the Rust stack. A moss recursion deep enough to exhaust it fails as a host stack overflow
  rather than as a moss error with a line, which is what the JavaScript machine gives.

## The browser

- The wasm build is the language and the compiler only: no files, no http, no serve. It is also the one build
  with no dependencies at all, since rustls is gated to the native targets.
