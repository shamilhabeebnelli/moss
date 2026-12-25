mod ast;
mod bytecode;
mod bytes;
mod http;
mod serve;
mod zlib;
mod engine;
mod json;
mod checker;
mod lexer;
mod parser;
mod resolver;
mod types;
#[cfg(target_arch = "wasm32")]
mod wasm;
mod vm;
#[cfg(target_arch = "wasm32")]
pub use wasm::*;

use std::env;
use std::fs;
use std::process::ExitCode;

fn main() -> ExitCode {
    let args: Vec<String> = env::args().collect();
    let Some(path) = args.iter().skip(1).find(|argument| !argument.starts_with('-')) else {
        eprintln!("moss-rs: give me a file to run");
        return ExitCode::FAILURE;
    };
    let bytecode_mode = args.iter().any(|argument| argument == "--bytecode") || path.ends_with(".json");
    if bytecode_mode {
        let text = match fs::read_to_string(path) {
            Ok(text) => text,
            Err(error) => {
                eprintln!("moss-rs: cannot read {path}: {error}");
                return ExitCode::FAILURE;
            }
        };
        let program = match bytecode::decode(&text) {
            Ok(program) => program,
            Err(error) => {
                eprintln!("moss-rs: {error}");
                return ExitCode::FAILURE;
            }
        };
        let rest = match args.iter().position(|argument| argument == "--") {
            Some(at) => args[at + 1..].to_vec(),
            None => Vec::new(),
        };
        if args.iter().any(|argument| argument == "--serve") {
            let workers = args
                .iter()
                .position(|argument| argument == "--workers")
                .and_then(|at| args.get(at + 1))
                .and_then(|value| value.parse::<usize>().ok())
                .unwrap_or(0);
            return match engine::serve_main(&text, rest, workers) {
                Ok(()) => ExitCode::SUCCESS,
                Err(error) => {
                    eprintln!("moss-rs: {error}");
                    ExitCode::FAILURE
                }
            };
        }
        let (output, failure) = engine::run_with_argv(program, 500_000_000, rest);
        for line in output {
            println!("{line}");
        }
        return match failure {
            Some(error) => {
                eprintln!("moss-rs: {error}");
                ExitCode::FAILURE
            }
            None => ExitCode::SUCCESS,
        };
    }
    let source = match fs::read_to_string(path) {
        Ok(source) => source,
        Err(error) => {
            eprintln!("moss-rs: cannot read {path}: {error}");
            return ExitCode::FAILURE;
        }
    };
    let tokens = match lexer::tokenize(&source) {
        Ok(tokens) => tokens,
        Err(error) => {
            eprintln!("moss-rs: {error}");
            return ExitCode::FAILURE;
        }
    };
    let mut parser = parser::Parser::new(tokens);
    let program = match parser.program() {
        Ok(program) => program,
        Err(error) => {
            eprintln!("moss-rs: {error}");
            return ExitCode::FAILURE;
        }
    };
    let base = std::path::Path::new(path)
        .parent()
        .map(|parent| parent.to_path_buf())
        .unwrap_or_else(|| std::path::PathBuf::from("."));
    let mut checker = checker::Checker::new();
    if let Err(error) = checker.check(&program) {
        eprintln!("moss-rs: {error}");
        return ExitCode::FAILURE;
    }
    let mut machine = vm::Machine::new(base);
    match machine.run(&program, parser.ids_used()) {
        Ok(()) => {
            for line in machine.output {
                println!("{line}");
            }
            ExitCode::SUCCESS
        }
        Err(error) => {
            eprintln!("moss-rs: {error}");
            ExitCode::FAILURE
        }
    }
}
