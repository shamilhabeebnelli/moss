#[path = "ast.rs"]
mod ast;
#[path = "checker.rs"]
mod checker;
#[path = "lexer.rs"]
mod lexer;
#[path = "parser.rs"]
mod parser;
#[path = "resolver.rs"]
mod resolver;
#[path = "types.rs"]
mod types;
#[path = "vm.rs"]
mod vm;
#[path = "wasm.rs"]
mod wasm;

pub use wasm::{moss_alloc, moss_run};
