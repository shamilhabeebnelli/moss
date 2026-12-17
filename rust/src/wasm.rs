use crate::{checker, lexer, parser, vm};
use std::cell::RefCell;
use std::os::raw::c_char;

thread_local! {
    static RESULT: RefCell<Vec<u8>> = RefCell::new(Vec::new());
}

pub fn run_source(source: &str) -> Result<String, String> {
    let tokens = lexer::tokenize(source)?;
    let mut parser = parser::Parser::new(tokens);
    let program = parser.program()?;
    let ids = parser.ids_used();
    let mut checker = checker::Checker::new();
    checker.check(&program)?;
    let mut machine = vm::Machine::new(std::path::PathBuf::from("."));
    machine.run(&program, ids)?;
    Ok(machine.output.join("\n"))
}

#[no_mangle]
pub extern "C" fn moss_alloc(length: usize) -> *mut u8 {
    let mut buffer = vec![0u8; length.max(1)];
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

#[no_mangle]
pub extern "C" fn moss_run(pointer: *mut u8, length: usize) -> *const c_char {
    let bytes = unsafe { Vec::from_raw_parts(pointer, length, length.max(1)) };
    let source = String::from_utf8_lossy(&bytes).to_string();
    let answer = run_source(&source);
    let payload = match answer {
        Ok(output) => format!("ok\u{1}{output}"),
        Err(error) => format!("err\u{1}{error}"),
    };
    let mut stored = payload.into_bytes();
    stored.push(0);
    RESULT.with(|slot| {
        let mut slot = slot.borrow_mut();
        *slot = stored;
        slot.as_ptr() as *const c_char
    })
}
