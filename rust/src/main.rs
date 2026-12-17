mod ast;
mod lexer;
mod parser;
mod vm;

use std::env;
use std::fs;
use std::process::ExitCode;

fn main() -> ExitCode {
    let args: Vec<String> = env::args().collect();
    let Some(path) = args.iter().skip(1).find(|argument| !argument.starts_with('-')) else {
        eprintln!("moss-rs: give me a file to run");
        return ExitCode::FAILURE;
    };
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
    let mut machine = vm::Machine::new();
    match machine.run(&program) {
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
