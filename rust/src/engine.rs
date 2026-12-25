use crate::bytecode::{Constant, Function, Op};
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

pub type EnvRef = Rc<RefCell<Env>>;

pub struct Env {
    vars: HashMap<String, Value>,
    parent: Option<EnvRef>,
}

impl Env {
    fn new(parent: Option<EnvRef>) -> EnvRef {
        Rc::new(RefCell::new(Env { vars: HashMap::new(), parent }))
    }

    fn define(env: &EnvRef, name: &str, value: Value) {
        env.borrow_mut().vars.insert(name.to_string(), value);
    }

    fn find(env: &EnvRef, name: &str) -> Option<EnvRef> {
        let mut current = Some(env.clone());
        while let Some(scope) = current {
            if scope.borrow().vars.contains_key(name) {
                return Some(scope);
            }
            current = scope.borrow().parent.clone();
        }
        None
    }

    fn get(env: &EnvRef, name: &str, line: u32) -> Result<Value, String> {
        match Env::find(env, name) {
            Some(scope) => Ok(scope.borrow().vars.get(name).cloned().unwrap_or(Value::Nil)),
            None => Err(format!("undefined name {name} at line {line}")),
        }
    }

    fn set(env: &EnvRef, name: &str, value: Value, line: u32) -> Result<(), String> {
        match Env::find(env, name) {
            Some(scope) => {
                scope.borrow_mut().vars.insert(name.to_string(), value);
                Ok(())
            }
            None => Err(format!("cannot assign to undefined name {name} at line {line}")),
        }
    }
}

#[derive(Clone)]
pub enum Value {
    Nil,
    Bool(bool),
    Number(f64),
    Text(Rc<String>),
    Bytes(Rc<Vec<u8>>),
    List(Rc<RefCell<Vec<Value>>>),
    Map(Rc<RefCell<MapValue>>),
    Function(Rc<Closure>),
    Builtin(&'static str),
}

pub struct Closure {
    pub proto: Rc<Function>,
    pub env: EnvRef,
}

pub struct MapValue {
    pub entries: Vec<(String, Value)>,
    index: HashMap<String, usize>,
}

impl MapValue {
    pub fn new() -> MapValue {
        MapValue { entries: Vec::new(), index: HashMap::new() }
    }

    pub fn get(&self, key: &str) -> Option<Value> {
        self.index.get(key).map(|at| self.entries[*at].1.clone())
    }

    pub fn set(&mut self, key: String, value: Value) {
        match self.index.get(&key) {
            Some(at) => self.entries[*at].1 = value,
            None => {
                self.index.insert(key.clone(), self.entries.len());
                self.entries.push((key, value));
            }
        }
    }

    pub fn has(&self, key: &str) -> bool {
        self.index.contains_key(key)
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn keys(&self) -> Vec<String> {
        self.entries.iter().map(|(key, _)| key.clone()).collect()
    }
}

pub fn text(value: &str) -> Value {
    Value::Text(Rc::new(value.to_string()))
}

pub fn list(items: Vec<Value>) -> Value {
    Value::List(Rc::new(RefCell::new(items)))
}

pub fn map_value(entries: Vec<(String, Value)>) -> Value {
    let mut map = MapValue::new();
    for (key, value) in entries {
        map.set(key, value);
    }
    Value::Map(Rc::new(RefCell::new(map)))
}

pub fn result_ok(value: Value) -> Value {
    map_value(vec![("ok".to_string(), Value::Bool(true)), ("value".to_string(), value)])
}

pub fn result_err(message: &str) -> Value {
    map_value(vec![("ok".to_string(), Value::Bool(false)), ("error".to_string(), text(message))])
}

pub fn type_name(value: &Value) -> &'static str {
    match value {
        Value::Nil => "nil",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::Text(_) => "string",
        Value::Bytes(_) => "bytes",
        Value::List(_) => "list",
        Value::Map(_) => "map",
        Value::Function(_) | Value::Builtin(_) => "function",
    }
}

pub fn format_number(number: f64) -> String {
    if number.is_nan() {
        return "NaN".to_string();
    }
    if number.is_infinite() {
        return if number > 0.0 { "Infinity".to_string() } else { "-Infinity".to_string() };
    }
    if number.fract() == 0.0 && number.abs() < 1e15 {
        return format!("{}", number as i64);
    }
    format!("{}", (number * 1e10).round() / 1e10)
}

pub fn format_value(value: &Value) -> String {
    match value {
        Value::Nil => "nil".to_string(),
        Value::Bool(flag) => if *flag { "true".to_string() } else { "false".to_string() },
        Value::Number(number) => format_number(*number),
        Value::Text(content) => content.to_string(),
        Value::Bytes(data) => format!("<bytes {}>", data.len()),
        Value::List(items) => {
            let inside: Vec<String> = items.borrow().iter().map(format_value).collect();
            format!("[{}]", inside.join(", "))
        }
        Value::Map(map) => {
            let inside: Vec<String> = map
                .borrow()
                .entries
                .iter()
                .map(|(key, item)| format!("{key}: {}", format_value(item)))
                .collect();
            format!("{{{}}}", inside.join(", "))
        }
        Value::Function(closure) => format!("<fn {}>", closure.proto.name),
        Value::Builtin(name) => format!("<fn {name}>"),
    }
}

pub fn truthy(value: &Value) -> bool {
    match value {
        Value::Nil => false,
        Value::Bool(flag) => *flag,
        _ => true,
    }
}

pub fn equal(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::Nil, Value::Nil) => true,
        (Value::Bool(one), Value::Bool(two)) => one == two,
        (Value::Number(one), Value::Number(two)) => one == two,
        (Value::Text(one), Value::Text(two)) => one == two,
        (Value::Bytes(one), Value::Bytes(two)) => one == two,
        (Value::List(one), Value::List(two)) => Rc::ptr_eq(one, two),
        (Value::Map(one), Value::Map(two)) => Rc::ptr_eq(one, two),
        (Value::Function(one), Value::Function(two)) => Rc::ptr_eq(one, two),
        (Value::Builtin(one), Value::Builtin(two)) => one == two,
        _ => false,
    }
}

pub fn deep_equal(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::List(one), Value::List(two)) => {
            let one = one.borrow();
            let two = two.borrow();
            one.len() == two.len() && one.iter().zip(two.iter()).all(|(a, b)| deep_equal(a, b))
        }
        (Value::Map(one), Value::Map(two)) => {
            let one = one.borrow();
            let two = two.borrow();
            one.len() == two.len()
                && one.entries.iter().all(|(key, value)| match two.get(key) {
                    Some(other) => deep_equal(value, &other),
                    None => false,
                })
        }
        _ => equal(left, right),
    }
}

pub fn key_text(value: &Value) -> String {
    match value {
        Value::Text(content) => content.to_string(),
        other => format_value(other),
    }
}

pub const BUILTINS: [&str; 84] = [
    "len", "str", "num", "http_get", "http_post", "bytes_from_codes", "bytes_codes", "bytes_len",
    "bytes_slice", "bytes_join", "bytes_from_text", "bytes_text", "base64_encode", "base64_decode",
    "http_get_bytes", "http_post_bytes", "http_get_bytes_for", "http_post_bytes_for", "env", "parse_json", "read_file", "write_file", "append_file",
    "inflate", "deflate", "deflate_raw", "read_bytes", "write_bytes", "append_bytes", "args", "run",
    "sleep", "parse_number", "type", "push", "pop", "keys", "has", "split", "join", "upper", "lower",
    "print", "json_parse", "json_stringify", "abs", "floor", "ceil", "round", "sqrt", "min", "max",
    "trim", "contains", "replace", "slice", "sort", "reverse", "sum", "text", "html", "json",
    "redirect", "status", "query", "clock", "test", "assert_equal", "assert_true", "ok", "err",
    "is_ok", "is_err", "unwrap", "unwrap_or", "error_of", "serve", "gc", "heap_stats",
    "list_dir", "make_dir", "remove_file", "rename_file", "file_size",
];

struct Frame {
    unit: Rc<Function>,
    pointer: usize,
    env: EnvRef,
}

struct State {
    unit: Rc<Function>,
    pointer: usize,
    env: EnvRef,
    stack: Vec<Value>,
    frames: Vec<Frame>,
}

pub struct Machine {
    pub output: Vec<String>,
    pub steps: u64,
    pub max_steps: u64,
    pub argv: Vec<String>,
    pub serve_calls: Vec<(u16, Value)>,
    pub serving: bool,
}

pub fn run(program: crate::bytecode::Program, max_steps: u64) -> Result<Vec<String>, String> {
    let (output, failure) = run_with_argv(program, max_steps, Vec::new());
    match failure {
        Some(error) => Err(error),
        None => Ok(output),
    }
}

pub fn run_with_argv(program: crate::bytecode::Program, max_steps: u64, argv: Vec<String>) -> (Vec<String>, Option<String>) {
    let mut machine = Machine { output: Vec::new(), steps: 0, max_steps, argv, serve_calls: Vec::new(), serving: false };
    let failure = machine.execute(program.main, program.constants).err();
    (machine.output, failure)
}

impl Machine {
    fn constant<'a>(constants: &'a [Constant], at: usize, line: u32) -> Result<&'a Constant, String> {
        constants.get(at).ok_or_else(|| format!("constant {at} is missing at line {line}"))
    }

    fn name_at(constants: &[Constant], at: usize, line: u32) -> Result<String, String> {
        match Machine::constant(constants, at, line)? {
            Constant::Text(content) => Ok(content.clone()),
            other => Err(format!("expected a name and found {} at line {line}", constant_type(other))),
        }
    }

    fn value_at(constants: &[Constant], at: usize, line: u32) -> Result<Value, String> {
        match Machine::constant(constants, at, line)? {
            Constant::Nil => Ok(Value::Nil),
            Constant::Bool(flag) => Ok(Value::Bool(*flag)),
            Constant::Number(number) => Ok(Value::Number(*number)),
            Constant::Text(content) => Ok(text(content)),
            Constant::Function(_) => Err(format!("a function is not a plain value at line {line}")),
        }
    }

    fn execute(&mut self, program: Rc<Function>, constants: Rc<Vec<Constant>>) -> Result<(), String> {
        let mut state = State { unit: program, pointer: 0, env: Env::new(None), stack: Vec::new(), frames: Vec::new() };
        for name in BUILTINS {
            Env::define(&state.env, name, Value::Builtin(name));
        }
        self.interpret(&mut state, &constants)
    }

    fn call_closure(&mut self, closure: Rc<Closure>, args: Vec<Value>, constants: &Rc<Vec<Constant>>) -> Result<Value, String> {
        let scope = Env::new(Some(closure.env.clone()));
        for (at, name) in closure.proto.params.iter().enumerate() {
            Env::define(&scope, name, args.get(at).cloned().unwrap_or(Value::Nil));
        }
        let mut state = State { unit: closure.proto.clone(), pointer: 0, env: scope, stack: Vec::new(), frames: Vec::new() };
        self.interpret(&mut state, constants)?;
        Ok(state.stack.pop().unwrap_or(Value::Nil))
    }

    fn interpret(&mut self, state: &mut State, constants: &Rc<Vec<Constant>>) -> Result<(), String> {
        while state.pointer < state.unit.code.len() {
            self.steps += 1;
            if self.steps > self.max_steps {
                let line = state.unit.lines.get(state.pointer).copied().unwrap_or(0);
                return Err(format!("the program ran too long and was stopped at line {line}"));
            }
            let (op, operand) = {
                let instruction = &state.unit.code[state.pointer];
                (instruction.op, instruction.operand)
            };
            let line = state.unit.lines.get(state.pointer).copied().unwrap_or(0);
            state.pointer += 1;
            match op {
                Op::Const => state.stack.push(Machine::value_at(&constants, operand, line)?),
                Op::Nil => state.stack.push(Value::Nil),
                Op::True => state.stack.push(Value::Bool(true)),
                Op::False => state.stack.push(Value::Bool(false)),
                Op::Get => {
                    let name = Machine::name_at(&constants, operand, line)?;
                    state.stack.push(Env::get(&state.env, &name, line)?);
                }
                Op::Set => {
                    let name = Machine::name_at(&constants, operand, line)?;
                    let value = state.stack.last().cloned().unwrap_or(Value::Nil);
                    Env::set(&state.env, &name, value, line)?;
                }
                Op::Define => {
                    let name = Machine::name_at(&constants, operand, line)?;
                    let value = state.stack.pop().unwrap_or(Value::Nil);
                    Env::define(&state.env, &name, value);
                }
                Op::EnterScope => state.env = Env::new(Some(state.env.clone())),
                Op::ExitScope => {
                    let parent = state.env.borrow().parent.clone();
                    if let Some(parent) = parent {
                        state.env = parent;
                    }
                }
                Op::Pop => {
                    state.stack.pop();
                }
                Op::Dup => {
                    let value = state.stack.last().cloned().unwrap_or(Value::Nil);
                    state.stack.push(value);
                }
                Op::Add => {
                    let right = state.stack.pop().unwrap_or(Value::Nil);
                    let left = state.stack.pop().unwrap_or(Value::Nil);
                    let answer = match (&left, &right) {
                        (Value::Number(one), Value::Number(two)) => Value::Number(one + two),
                        (Value::List(one), Value::List(two)) => {
                            let mut items = one.borrow().clone();
                            items.extend(two.borrow().iter().cloned());
                            list(items)
                        }
                        (Value::Text(_), _) | (_, Value::Text(_)) => {
                            text(&format!("{}{}", format_value(&left), format_value(&right)))
                        }
                        _ => {
                            return Err(format!(
                                "cannot add a {} and a {} at line {line}",
                                type_name(&left),
                                type_name(&right)
                            ))
                        }
                    };
                    state.stack.push(answer);
                }
                Op::Sub | Op::Mul | Op::Div | Op::Mod => {
                    let right = state.stack.pop().unwrap_or(Value::Nil);
                    let left = state.stack.pop().unwrap_or(Value::Nil);
                    let (one, two) = match (&left, &right) {
                        (Value::Number(one), Value::Number(two)) => (*one, *two),
                        _ => {
                            return Err(format!(
                                "{} needs numbers, got {} and {} at line {line}",
                                op.name().to_lowercase(),
                                type_name(&left),
                                type_name(&right)
                            ))
                        }
                    };
                    let answer = match op {
                        Op::Sub => one - two,
                        Op::Mul => one * two,
                        Op::Div => {
                            if two == 0.0 {
                                return Err(format!("division by zero at line {line}"));
                            }
                            one / two
                        }
                        _ => {
                            if two == 0.0 {
                                return Err(format!("division by zero at line {line}"));
                            }
                            one % two
                        }
                    };
                    state.stack.push(Value::Number(answer));
                }
                Op::Neg => {
                    let value = state.stack.pop().unwrap_or(Value::Nil);
                    match value {
                        Value::Number(number) => state.stack.push(Value::Number(-number)),
                        other => return Err(format!("cannot negate a {} at line {line}", type_name(&other))),
                    }
                }
                Op::Not => {
                    let value = state.stack.pop().unwrap_or(Value::Nil);
                    state.stack.push(Value::Bool(!truthy(&value)));
                }
                Op::Eq | Op::Ne => {
                    let right = state.stack.pop().unwrap_or(Value::Nil);
                    let left = state.stack.pop().unwrap_or(Value::Nil);
                    let same = equal(&left, &right);
                    state.stack.push(Value::Bool(if op == Op::Eq { same } else { !same }));
                }
                Op::Lt | Op::Le | Op::Gt | Op::Ge => {
                    let right = state.stack.pop().unwrap_or(Value::Nil);
                    let left = state.stack.pop().unwrap_or(Value::Nil);
                    let answer = match (&left, &right) {
                        (Value::Number(one), Value::Number(two)) => compare(op, one.partial_cmp(two)),
                        (Value::Text(one), Value::Text(two)) => compare(op, Some(one.cmp(two))),
                        _ => {
                            return Err(format!(
                                "cannot compare a {} and a {} at line {line}",
                                type_name(&left),
                                type_name(&right)
                            ))
                        }
                    };
                    state.stack.push(Value::Bool(answer));
                }
                Op::Jump => state.pointer = operand,
                Op::JumpIfFalse => {
                    let value = state.stack.pop().unwrap_or(Value::Nil);
                    if !truthy(&value) {
                        state.pointer = operand;
                    }
                }
                Op::JumpIfFalseKeep => {
                    let value = state.stack.last().cloned().unwrap_or(Value::Nil);
                    if !truthy(&value) {
                        state.pointer = operand;
                    }
                }
                Op::JumpIfTrueKeep => {
                    let value = state.stack.last().cloned().unwrap_or(Value::Nil);
                    if truthy(&value) {
                        state.pointer = operand;
                    }
                }
                Op::Closure => match Machine::constant(&constants, operand, line)? {
                    Constant::Function(proto) => {
                        state.stack.push(Value::Function(Rc::new(Closure { proto: proto.clone(), env: state.env.clone() })));
                    }
                    _ => return Err(format!("closure {operand} is not a function at line {line}")),
                },
                Op::Call => {
                    let count = operand;
                    let mut args = vec![Value::Nil; count];
                    for at in (0..count).rev() {
                        args[at] = state.stack.pop().unwrap_or(Value::Nil);
                    }
                    let callee = state.stack.pop().unwrap_or(Value::Nil);
                    match callee {
                        Value::Builtin(name) => {
                            let answer = self.call_builtin(name, &args, line)?;
                            state.stack.push(answer);
                        }
                        Value::Function(closure) => {
                            if args.len() != closure.proto.arity {
                                return Err(format!(
                                    "{} takes {} argument(s) and got {} at line {line}",
                                    closure.proto.name,
                                    closure.proto.arity,
                                    args.len()
                                ));
                            }
                            state.frames.push(Frame { unit: state.unit.clone(), pointer: state.pointer, env: state.env.clone() });
                            let scope = Env::new(Some(closure.env.clone()));
                            for (at, name) in closure.proto.params.iter().enumerate() {
                                Env::define(&scope, name, args[at].clone());
                            }
                            state.env = scope;
                            state.unit = closure.proto.clone();
                            state.pointer = 0;
                        }
                        other => return Err(format!("cannot call a {} at line {line}", type_name(&other))),
                    }
                }
                Op::Return => {
                    let value = state.stack.pop().unwrap_or(Value::Nil);
                    match state.frames.pop() {
                        Some(frame) => {
                            state.unit = frame.unit;
                            state.pointer = frame.pointer;
                            state.env = frame.env;
                            state.stack.push(value);
                        }
                        None => {
                            state.stack.push(value);
                            state.pointer = state.unit.code.len();
                        }
                    }
                }
                Op::Try => {
                    let value = state.stack.last().cloned().unwrap_or(Value::Nil);
                    let (ok, payload) = match &value {
                        Value::Map(map) => {
                            let map = map.borrow();
                            match map.get("ok") {
                                Some(Value::Bool(flag)) => (flag, map.get(if flag { "value" } else { "error" }).unwrap_or(Value::Nil)),
                                _ => return Err(format!("? needs a result value at line {line}")),
                            }
                        }
                        _ => return Err(format!("? needs a result value at line {line}")),
                    };
                    if ok {
                        state.stack.pop();
                        state.stack.push(payload);
                    } else {
                        match state.frames.pop() {
                            Some(frame) => {
                                state.unit = frame.unit;
                                state.pointer = frame.pointer;
                                state.env = frame.env;
                                state.stack.pop();
                                state.stack.push(value);
                            }
                            None => {
                                state.stack.push(value);
                                state.pointer = state.unit.code.len();
                            }
                        }
                    }
                }
                Op::Print => {
                    let value = state.stack.pop().unwrap_or(Value::Nil);
                    self.output.push(format_value(&value));
                }
                Op::BuildList => {
                    let count = operand.min(state.stack.len());
                    let items = state.stack.split_off(state.stack.len() - count);
                    state.stack.push(list(items));
                }
                Op::BuildMap => {
                    let count = (operand * 2).min(state.stack.len());
                    let entries = state.stack.split_off(state.stack.len() - count);
                    let mut map = MapValue::new();
                    for pair in entries.chunks(2) {
                        if pair.len() == 2 {
                            map.set(key_text(&pair[0]), pair[1].clone());
                        }
                    }
                    state.stack.push(Value::Map(Rc::new(RefCell::new(map))));
                }
                Op::IndexGet => {
                    let index = state.stack.pop().unwrap_or(Value::Nil);
                    let object = state.stack.pop().unwrap_or(Value::Nil);
                    state.stack.push(index_get(&object, &index, line)?);
                }
                Op::IndexSet => {
                    let value = state.stack.pop().unwrap_or(Value::Nil);
                    let index = state.stack.pop().unwrap_or(Value::Nil);
                    let object = state.stack.pop().unwrap_or(Value::Nil);
                    index_set(&object, &index, value.clone(), line)?;
                    state.stack.push(value);
                }
                Op::GetField => {
                    let name = Machine::name_at(&constants, operand, line)?;
                    let object = state.stack.pop().unwrap_or(Value::Nil);
                    match object {
                        Value::Map(map) => state.stack.push(map.borrow().get(&name).unwrap_or(Value::Nil)),
                        other => return Err(format!("cannot read .{name} from a {} at line {line}", type_name(&other))),
                    }
                }
                Op::SetField => {
                    let name = Machine::name_at(&constants, operand, line)?;
                    let value = state.stack.pop().unwrap_or(Value::Nil);
                    let object = state.stack.pop().unwrap_or(Value::Nil);
                    match object {
                        Value::Map(map) => {
                            map.borrow_mut().set(name, value.clone());
                            state.stack.push(value);
                        }
                        other => return Err(format!("cannot set .{name} on a {} at line {line}", type_name(&other))),
                    }
                }
                Op::Len => {
                    let value = state.stack.pop().unwrap_or(Value::Nil);
                    let size = match &value {
                        Value::Text(content) => content.encode_utf16().count(),
                        Value::List(items) => items.borrow().len(),
                        Value::Map(map) => map.borrow().len(),
                        other => return Err(format!("cannot take the length of a {} at line {line}", type_name(other))),
                    };
                    state.stack.push(Value::Number(size as f64));
                }
                Op::Halt => state.pointer = state.unit.code.len(),
            }
        }
        Ok(())
    }
}

fn constant_type(constant: &Constant) -> &'static str {
    match constant {
        Constant::Nil => "nil",
        Constant::Bool(_) => "boolean",
        Constant::Number(_) => "number",
        Constant::Text(_) => "string",
        Constant::Function(_) => "function",
    }
}

fn compare(op: Op, ordering: Option<std::cmp::Ordering>) -> bool {
    use std::cmp::Ordering;
    match ordering {
        Some(ordering) => match op {
            Op::Lt => ordering == Ordering::Less,
            Op::Le => ordering != Ordering::Greater,
            Op::Gt => ordering == Ordering::Greater,
            _ => ordering != Ordering::Less,
        },
        None => false,
    }
}

fn whole(number: &Value) -> Option<f64> {
    match number {
        Value::Number(value) if value.fract() == 0.0 && value.is_finite() => Some(*value),
        _ => None,
    }
}

fn index_get(object: &Value, index: &Value, line: u32) -> Result<Value, String> {
    match object {
        Value::List(items) => {
            let at = whole(index).ok_or_else(|| format!("a list needs a whole number index at line {line}"))?;
            let items = items.borrow();
            if at < 0.0 || at >= items.len() as f64 {
                return Err(format!("index {} is outside a list of {} at line {line}", format_number(at), items.len()));
            }
            Ok(items[at as usize].clone())
        }
        Value::Text(content) => {
            let at = whole(index).ok_or_else(|| format!("a string needs a whole number index at line {line}"))?;
            let length = content.chars().count();
            if at < 0.0 || at >= length as f64 {
                return Err(format!("index {} is outside a string of {} at line {line}", format_number(at), length));
            }
            Ok(text(&content.chars().nth(at as usize).unwrap_or(' ').to_string()))
        }
        Value::Map(map) => {
            let key = key_text(index);
            let map = map.borrow();
            Ok(map.get(&key).unwrap_or(Value::Nil))
        }
        other => Err(format!("cannot index a {} at line {line}", type_name(other))),
    }
}

fn index_set(object: &Value, index: &Value, value: Value, line: u32) -> Result<(), String> {
    match object {
        Value::List(items) => {
            let at = whole(index).ok_or_else(|| format!("a list needs a whole number index at line {line}"))?;
            let mut items = items.borrow_mut();
            if at < 0.0 || at >= items.len() as f64 {
                return Err(format!("index {} is outside a list of {} at line {line}", format_number(at), items.len()));
            }
            items[at as usize] = value;
            Ok(())
        }
        Value::Map(map) => {
            map.borrow_mut().set(key_text(index), value);
            Ok(())
        }
        other => Err(format!("cannot assign into a {} at line {line}", type_name(other))),
    }
}

fn bounds(length: usize, start: f64, end: f64) -> (usize, usize) {
    let length = length as f64;
    let start = if start < 0.0 { (length + start).max(0.0) } else { start.min(length) };
    let end = if end < 0.0 { (length + end).max(0.0) } else { end.min(length) };
    let start = start.trunc() as usize;
    let end = end.trunc() as usize;
    if end < start {
        (start, start)
    } else {
        (start, end)
    }
}

fn needs_number(name: &str, args: &[Value], at: usize, line: u32) -> Result<f64, String> {
    match args.get(at) {
        Some(Value::Number(number)) => Ok(*number),
        Some(other) => Err(format!("{name}() needs a number and is given a {} at line {line}", type_name(other))),
        None => Err(format!("{name}() needs a number and is given nil at line {line}")),
    }
}

fn needs_text<'a>(name: &str, args: &'a [Value], at: usize, line: u32) -> Result<&'a str, String> {
    match args.get(at) {
        Some(Value::Text(content)) => Ok(content.as_str()),
        Some(other) => Err(format!("{name}() needs a string and is given a {} at line {line}", type_name(other))),
        None => Err(format!("{name}() needs a string and is given nil at line {line}")),
    }
}

fn no_host(name: &str, line: u32) -> String {
    format!("{name}() needs a host and the bytecode engine runs without one at line {line}")
}

impl Machine {
    fn call_builtin(&mut self, name: &str, args: &[Value], line: u32) -> Result<Value, String> {
        match name {
            "len" => match args.first() {
                Some(Value::Text(content)) => Ok(Value::Number(content.encode_utf16().count() as f64)),
                Some(Value::Bytes(data)) => Ok(Value::Number(data.len() as f64)),
                Some(Value::List(items)) => Ok(Value::Number(items.borrow().len() as f64)),
                Some(Value::Map(map)) => Ok(Value::Number(map.borrow().len() as f64)),
                Some(other) => Err(format!("len() cannot measure a {} at line {line}", type_name(other))),
                None => Err(format!("len() cannot measure a nil at line {line}")),
            },
            "str" => Ok(text(&format_value(args.first().unwrap_or(&Value::Nil)))),
            "num" => match args.first() {
                Some(Value::Number(number)) => Ok(Value::Number(*number)),
                Some(Value::Text(content)) => {
                    let trimmed = content.trim();
                    if trimmed.is_empty() {
                        return Ok(Value::Number(0.0));
                    }
                    match trimmed.parse::<f64>() {
                        Ok(number) => Ok(Value::Number(number)),
                        Err(_) => Err(format!("num() cannot read {} at line {line}", crate::json::quote(content))),
                    }
                }
                Some(other) => Err(format!("num() cannot convert a {} at line {line}", type_name(other))),
                None => Err(format!("num() cannot convert a nil at line {line}")),
            },
            "parse_number" => match args.first() {
                Some(Value::Number(number)) => Ok(result_ok(Value::Number(*number))),
                Some(Value::Text(content)) => {
                    let trimmed = content.trim();
                    if trimmed.is_empty() {
                        return Ok(result_err("there is no number here"));
                    }
                    match trimmed.parse::<f64>() {
                        Ok(number) => Ok(result_ok(Value::Number(number))),
                        Err(_) => Ok(result_err(&format!("{} is not a number", crate::json::quote(content)))),
                    }
                }
                Some(other) => Ok(result_err(&format!("cannot read a {} as a number", type_name(other)))),
                None => Ok(result_err("cannot read a nil as a number")),
            },
            "type" => Ok(text(type_name(args.first().unwrap_or(&Value::Nil)))),
            "push" => match args.first() {
                Some(Value::List(items)) => {
                    items.borrow_mut().push(args.get(1).cloned().unwrap_or(Value::Nil));
                    Ok(args[0].clone())
                }
                Some(other) => Err(format!("push() needs a list, got a {} at line {line}", type_name(other))),
                None => Err(format!("push() needs a list, got a nil at line {line}")),
            },
            "pop" => match args.first() {
                Some(Value::List(items)) => Ok(items.borrow_mut().pop().unwrap_or(Value::Nil)),
                Some(other) => Err(format!("pop() needs a list, got a {} at line {line}", type_name(other))),
                None => Err(format!("pop() needs a list, got a nil at line {line}")),
            },
            "keys" => match args.first() {
                Some(Value::Map(map)) => Ok(list(map.borrow().keys().into_iter().map(|key| text(&key)).collect())),
                Some(other) => Err(format!("keys() needs a map, got a {} at line {line}", type_name(other))),
                None => Err(format!("keys() needs a map, got a nil at line {line}")),
            },
            "has" => match args.first() {
                Some(Value::Map(map)) => {
                    let key = key_text(args.get(1).unwrap_or(&Value::Nil));
                    Ok(Value::Bool(map.borrow().has(&key)))
                }
                Some(Value::List(items)) => match args.get(1) {
                    Some(Value::Number(number)) => {
                        let length = items.borrow().len() as f64;
                        Ok(Value::Bool(*number >= 0.0 && *number < length))
                    }
                    _ => Ok(Value::Bool(false)),
                },
                Some(other) => Err(format!("has() needs a map or a list, got a {} at line {line}", type_name(other))),
                None => Err(format!("has() needs a map or a list, got a nil at line {line}")),
            },
            "split" => {
                let content = needs_text("split", args, 0, line)?;
                let separator = needs_text("split", args, 1, line)?;
                let parts: Vec<Value> = if separator.is_empty() {
                    content.chars().map(|character| text(&character.to_string())).collect()
                } else {
                    content.split(separator).map(text).collect()
                };
                Ok(list(parts))
            }
            "join" => match args.first() {
                Some(Value::List(items)) => {
                    let separator = needs_text("join", args, 1, line)?;
                    let parts: Vec<String> = items.borrow().iter().map(format_value).collect();
                    Ok(text(&parts.join(separator)))
                }
                _ => Err(format!("join() needs a list and a string at line {line}")),
            },
            "upper" => Ok(text(&needs_text("upper", args, 0, line)?.to_uppercase())),
            "lower" => Ok(text(&needs_text("lower", args, 0, line)?.to_lowercase())),
            "trim" => Ok(text(needs_text("trim", args, 0, line)?.trim())),
            "contains" => {
                let content = needs_text("contains", args, 0, line)?;
                let part = needs_text("contains", args, 1, line)?;
                Ok(Value::Bool(content.contains(part)))
            }
            "replace" => {
                let content = needs_text("replace", args, 0, line)?;
                let from = needs_text("replace", args, 1, line)?;
                let to = needs_text("replace", args, 2, line)?;
                let answer = if from.is_empty() {
                    content.chars().map(|character| character.to_string()).collect::<Vec<String>>().join(to)
                } else {
                    content.split(from).collect::<Vec<&str>>().join(to)
                };
                Ok(text(&answer))
            }
            "slice" => match args.first() {
                Some(Value::List(items)) => {
                    let start = needs_number("slice", args, 1, line)?;
                    let end = needs_number("slice", args, 2, line)?;
                    let items = items.borrow();
                    let (from, to) = bounds(items.len(), start, end);
                    Ok(list(items[from..to].to_vec()))
                }
                Some(Value::Bytes(data)) => {
                    let start = needs_number("slice", args, 1, line)?;
                    let end = needs_number("slice", args, 2, line)?;
                    let (from, to) = bounds(data.len(), start, end);
                    Ok(Value::Bytes(Rc::new(data[from..to].to_vec())))
                }
                Some(Value::Text(content)) => {
                    let start = needs_number("slice", args, 1, line)?;
                    let end = needs_number("slice", args, 2, line)?;
                    let characters: Vec<char> = content.chars().collect();
                    let (from, to) = bounds(characters.len(), start, end);
                    Ok(text(&characters[from..to].iter().collect::<String>()))
                }
                Some(other) => Err(format!("slice() cannot cut a {} at line {line}", type_name(other))),
                None => Err(format!("slice() cannot cut a nil at line {line}")),
            },
            "sort" => match args.first() {
                Some(Value::List(items)) => {
                    let mut sorted = items.borrow().clone();
                    sorted.sort_by(|left, right| match (left, right) {
                        (Value::Number(one), Value::Number(two)) => one.partial_cmp(two).unwrap_or(std::cmp::Ordering::Equal),
                        _ => format_value(left).cmp(&format_value(right)),
                    });
                    Ok(list(sorted))
                }
                Some(other) => Err(format!("sort() needs a list, got a {} at line {line}", type_name(other))),
                None => Err(format!("sort() needs a list, got a nil at line {line}")),
            },
            "reverse" => match args.first() {
                Some(Value::List(items)) => {
                    let mut reversed = items.borrow().clone();
                    reversed.reverse();
                    Ok(list(reversed))
                }
                Some(other) => Err(format!("reverse() needs a list, got a {} at line {line}", type_name(other))),
                None => Err(format!("reverse() needs a list, got a nil at line {line}")),
            },
            "sum" => match args.first() {
                Some(Value::List(items)) => {
                    let mut total = 0.0;
                    for item in items.borrow().iter() {
                        match item {
                            Value::Number(number) => total += number,
                            _ => return Err(format!("sum() needs a list of numbers at line {line}")),
                        }
                    }
                    Ok(Value::Number(total))
                }
                Some(other) => Err(format!("sum() needs a list, got a {} at line {line}", type_name(other))),
                None => Err(format!("sum() needs a list, got a nil at line {line}")),
            },
            _ => self.call_builtin_more(name, args, line),
        }
    }
}

impl Machine {
    fn call_builtin_more(&mut self, name: &str, args: &[Value], line: u32) -> Result<Value, String> {
        match name {
            "print" => {
                self.output.push(format_value(args.first().unwrap_or(&Value::Nil)));
                Ok(Value::Nil)
            }
            "json_parse" => {
                let content = needs_text("json_parse", args, 0, line)?;
                match crate::json::parse(content) {
                    Ok(value) => Ok(from_json(&value)),
                    Err(error) => Err(format!("json_parse() could not read that: {error} at line {line}")),
                }
            }
            "parse_json" => {
                let content = match args.first() {
                    Some(Value::Text(content)) => content,
                    Some(other) => return Ok(result_err(&format!("cannot read a {} as json", type_name(other)))),
                    None => return Ok(result_err("cannot read a nil as json")),
                };
                match crate::json::parse(content) {
                    Ok(value) => Ok(result_ok(from_json(&value))),
                    Err(error) => Ok(result_err(&format!("not json: {error}"))),
                }
            }
            "json_stringify" => Ok(text(&to_json(args.first().unwrap_or(&Value::Nil)).to_string())),
            "abs" => Ok(Value::Number(needs_number("abs", args, 0, line)?.abs())),
            "floor" => Ok(Value::Number(needs_number("floor", args, 0, line)?.floor())),
            "ceil" => Ok(Value::Number(needs_number("ceil", args, 0, line)?.ceil())),
            "round" => Ok(Value::Number(needs_number("round", args, 0, line)?.round())),
            "sqrt" => {
                let number = needs_number("sqrt", args, 0, line)?;
                if number < 0.0 {
                    return Err(format!("sqrt() needs a number that is not negative at line {line}"));
                }
                Ok(Value::Number(number.sqrt()))
            }
            "min" => {
                let one = needs_number("min", args, 0, line)?;
                let two = needs_number("min", args, 1, line)?;
                Ok(Value::Number(one.min(two)))
            }
            "max" => {
                let one = needs_number("max", args, 0, line)?;
                let two = needs_number("max", args, 1, line)?;
                Ok(Value::Number(one.max(two)))
            }
            "text" => Ok(response(200.0, &format_value(args.first().unwrap_or(&Value::Nil)), "text/plain; charset=utf-8")),
            "html" => Ok(response(200.0, &format_value(args.first().unwrap_or(&Value::Nil)), "text/html; charset=utf-8")),
            "json" => Ok(response(200.0, &to_json(args.first().unwrap_or(&Value::Nil)).to_string(), "application/json")),
            "redirect" => Ok(map_value(vec![
                ("status".to_string(), Value::Number(302.0)),
                ("body".to_string(), text("")),
                ("type".to_string(), text("text/plain")),
                ("location".to_string(), text(&format_value(args.first().unwrap_or(&Value::Nil)))),
            ])),
            "status" => {
                let code = needs_number("status", args, 0, line)?;
                match args.get(1) {
                    Some(Value::Map(map)) => {
                        let entries = map.borrow().entries.clone();
                        let mut copy = MapValue::new();
                        for (key, value) in entries {
                            copy.set(key, value);
                        }
                        copy.set("status".to_string(), Value::Number(code));
                        Ok(Value::Map(Rc::new(RefCell::new(copy))))
                    }
                    _ => Err(format!("status() needs a number and a response at line {line}")),
                }
            }
            "query" => match args.first() {
                Some(Value::Map(request)) => {
                    let request = request.borrow();
                    let key = key_text(args.get(1).unwrap_or(&Value::Nil));
                    let found = match request.get("query") {
                        Some(Value::Map(values)) => values.borrow().get(&key),
                        _ => None,
                    };
                    Ok(found.unwrap_or_else(|| args.get(2).cloned().unwrap_or(Value::Nil)))
                }
                _ => Err(format!("query() needs a request at line {line}")),
            },
            "clock" => {
                let now = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|span| span.as_secs_f64())
                    .unwrap_or(0.0);
                Ok(Value::Number(now))
            }
            "test" | "assert_equal" | "assert_true" => Err(format!("{name}() only runs under moss test at line {line}")),
            "ok" => Ok(result_ok(args.first().cloned().unwrap_or(Value::Nil))),
            "err" => match args.first() {
                Some(Value::Text(content)) => Ok(result_err(content)),
                _ => Err(format!("err() needs a message string at line {line}")),
            },
            "is_ok" | "is_err" => match args.first() {
                Some(Value::Map(map)) => {
                    let map = map.borrow();
                    let flag = match map.get("ok") {
                        Some(Value::Bool(flag)) => flag,
                        _ => return Err(format!("{name}() needs a result at line {line}")),
                    };
                    Ok(Value::Bool(if name == "is_ok" { flag } else { !flag }))
                }
                _ => Err(format!("{name}() needs a result at line {line}")),
            },
            "unwrap" => match args.first() {
                Some(Value::Map(map)) => {
                    let map = map.borrow();
                    match map.get("ok") {
                        Some(Value::Bool(true)) => Ok(map.get("value").unwrap_or(Value::Nil)),
                        Some(Value::Bool(false)) => Err(format!(
                            "unwrap() on an error: {} at line {line}",
                            format_value(&map.get("error").unwrap_or(Value::Nil))
                        )),
                        _ => Err(format!("unwrap() needs a result at line {line}")),
                    }
                }
                _ => Err(format!("unwrap() needs a result at line {line}")),
            },
            "unwrap_or" => match args.first() {
                Some(Value::Map(map)) => {
                    let map = map.borrow();
                    match map.get("ok") {
                        Some(Value::Bool(true)) => Ok(map.get("value").unwrap_or(Value::Nil)),
                        Some(Value::Bool(false)) => Ok(args.get(1).cloned().unwrap_or(Value::Nil)),
                        _ => Err(format!("unwrap_or() needs a result at line {line}")),
                    }
                }
                _ => Err(format!("unwrap_or() needs a result at line {line}")),
            },
            "error_of" => match args.first() {
                Some(Value::Map(map)) => {
                    let map = map.borrow();
                    match map.get("ok") {
                        Some(Value::Bool(true)) => Ok(Value::Nil),
                        Some(Value::Bool(false)) => Ok(map.get("error").unwrap_or(Value::Nil)),
                        _ => Err(format!("error_of() needs a result at line {line}")),
                    }
                }
                _ => Err(format!("error_of() needs a result at line {line}")),
            },
            "gc" => Ok(Value::Number(0.0)),
            "heap_stats" => Ok(map_value(vec![
                ("live".to_string(), Value::Number(0.0)),
                ("collections".to_string(), Value::Number(0.0)),
                ("allocated".to_string(), Value::Number(0.0)),
            ])),
            "args" => Ok(list(self.argv.iter().map(|word| text(word)).collect())),
            "read_file" => {
                let path = needs_text("read_file", args, 0, line)?.to_string();
                match std::fs::read_to_string(&path) {
                    Ok(contents) => Ok(result_ok(text(&contents))),
                    Err(error) => Ok(result_err(&file_error(&error, &path, "open"))),
                }
            }
            "write_file" => {
                let path = needs_text("write_file", args, 0, line)?.to_string();
                let contents = format_value(args.get(1).unwrap_or(&Value::Nil));
                match std::fs::write(&path, contents) {
                    Ok(()) => Ok(result_ok(Value::Nil)),
                    Err(error) => Ok(result_err(&file_error(&error, &path, "open"))),
                }
            }
            "append_file" => {
                let path = needs_text("append_file", args, 0, line)?.to_string();
                let contents = format_value(args.get(1).unwrap_or(&Value::Nil));
                match std::fs::OpenOptions::new().create(true).append(true).open(&path) {
                    Ok(mut file) => match std::io::Write::write_all(&mut file, contents.as_bytes()) {
                        Ok(()) => Ok(result_ok(Value::Nil)),
                        Err(error) => Ok(result_err(&file_error(&error, &path, "open"))),
                    },
                    Err(error) => Ok(result_err(&file_error(&error, &path, "open"))),
                }
            }
            "sleep" => {
                let milliseconds = needs_number("sleep", args, 0, line)?;
                if milliseconds < 0.0 {
                    return Err(format!("sleep() needs a number of milliseconds at line {line}"));
                }
                std::thread::sleep(std::time::Duration::from_millis(milliseconds as u64));
                Ok(Value::Nil)
            }
            "bytes_from_codes" => match args.first() {
                Some(Value::List(items)) => {
                    let items = items.borrow();
                    let mut data = Vec::with_capacity(items.len());
                    for (index, item) in items.iter().enumerate() {
                        match item {
                            Value::Number(number) if number.fract() == 0.0 && *number >= 0.0 && *number <= 255.0 => data.push(*number as u8),
                            other => {
                                return Err(format!(
                                    "bytes_from_codes() needs whole numbers from 0 to 255, and item {} is {} at line {line}",
                                    index + 1,
                                    format_value(other)
                                ))
                            }
                        }
                    }
                    Ok(Value::Bytes(Rc::new(data)))
                }
                _ => Err(format!("bytes_from_codes() needs a list of numbers at line {line}")),
            },
            "bytes_codes" => {
                let data = needs_bytes("bytes_codes", args, 0, line)?;
                Ok(list(data.iter().map(|byte| Value::Number(*byte as f64)).collect()))
            }
            "bytes_len" => Ok(Value::Number(needs_bytes("bytes_len", args, 0, line)?.len() as f64)),
            "bytes_slice" => {
                let data = needs_bytes("bytes_slice", args, 0, line)?;
                let start = needs_number("bytes_slice", args, 1, line)?;
                let end = needs_number("bytes_slice", args, 2, line)?;
                let (from, to) = bounds(data.len(), start, end);
                Ok(Value::Bytes(Rc::new(data[from..to].to_vec())))
            }
            "bytes_join" => match args.first() {
                Some(Value::List(items)) => {
                    let items = items.borrow();
                    let mut data = Vec::new();
                    for item in items.iter() {
                        match item {
                            Value::Bytes(part) => data.extend(part.iter().copied()),
                            other => return Err(format!("bytes_join() needs bytes and is given a {} at line {line}", type_name(other))),
                        }
                    }
                    Ok(Value::Bytes(Rc::new(data)))
                }
                _ => Err(format!("bytes_join() needs a list of bytes at line {line}")),
            },
            "bytes_from_text" => {
                let content = needs_text("bytes_from_text", args, 0, line)?;
                Ok(Value::Bytes(Rc::new(content.as_bytes().to_vec())))
            }
            "bytes_text" => {
                let data = needs_bytes("bytes_text", args, 0, line)?;
                match std::str::from_utf8(&data) {
                    Ok(content) => Ok(result_ok(text(content))),
                    Err(_) => Ok(result_err("bytes_text() was given bytes that are not utf-8")),
                }
            }
            "base64_encode" => {
                let data = needs_bytes("base64_encode", args, 0, line)?;
                Ok(text(&crate::bytes::encode(&data)))
            }
            "base64_decode" => match args.first() {
                Some(Value::Text(content)) => match crate::bytes::decode(content) {
                    Some(data) => Ok(result_ok(Value::Bytes(Rc::new(data)))),
                    None => Ok(result_err("base64_decode() was given something that is not base64")),
                },
                Some(other) => Ok(result_err(&format!("base64_decode() needs a string and is given a {} at line {line}", type_name(other)))),
                None => Ok(result_err("base64_decode() needs a string and is given nil")),
            },
            "inflate" => {
                let data = needs_bytes("inflate", args, 0, line)?;
                match crate::zlib::inflate(&data) {
                    Ok(out) => Ok(result_ok(Value::Bytes(Rc::new(out)))),
                    Err(error) => Ok(result_err(&error)),
                }
            }
            "deflate" => {
                let data = needs_bytes("deflate", args, 0, line)?;
                Ok(result_ok(Value::Bytes(Rc::new(crate::zlib::deflate(&data)))))
            }
            "deflate_raw" => {
                let data = needs_bytes("deflate_raw", args, 0, line)?;
                Ok(result_ok(Value::Bytes(Rc::new(crate::zlib::deflate_raw(&data)))))
            }
            "read_bytes" => {
                let path = needs_text("read_bytes", args, 0, line)?.to_string();
                match std::fs::read(&path) {
                    Ok(data) => Ok(result_ok(Value::Bytes(Rc::new(data)))),
                    Err(error) => Ok(result_err(&file_error(&error, &path, "open"))),
                }
            }
            "write_bytes" => {
                let path = needs_text("write_bytes", args, 0, line)?.to_string();
                let data = needs_bytes("write_bytes", args, 1, line)?;
                match std::fs::write(&path, data.as_slice()) {
                    Ok(()) => Ok(result_ok(Value::Nil)),
                    Err(error) => Ok(result_err(&file_error(&error, &path, "open"))),
                }
            }
            "append_bytes" => {
                let path = needs_text("append_bytes", args, 0, line)?.to_string();
                let data = needs_bytes("append_bytes", args, 1, line)?;
                match std::fs::OpenOptions::new().create(true).append(true).open(&path) {
                    Ok(mut file) => match std::io::Write::write_all(&mut file, data.as_slice()) {
                        Ok(()) => Ok(result_ok(Value::Nil)),
                        Err(error) => Ok(result_err(&file_error(&error, &path, "open"))),
                    },
                    Err(error) => Ok(result_err(&file_error(&error, &path, "open"))),
                }
            }
            "list_dir" => {
                let path = needs_text("list_dir", args, 0, line)?.to_string();
                match std::fs::read_dir(&path) {
                    Ok(entries) => {
                        let mut names: Vec<String> = entries
                            .filter_map(|entry| entry.ok())
                            .map(|entry| entry.file_name().to_string_lossy().to_string())
                            .collect();
                        names.sort();
                        Ok(result_ok(list(names.iter().map(|name| text(name)).collect())))
                    }
                    Err(error) => Ok(result_err(&file_error(&error, &path, "scandir"))),
                }
            }
            "make_dir" => {
                let path = needs_text("make_dir", args, 0, line)?.to_string();
                match std::fs::create_dir_all(&path) {
                    Ok(()) => Ok(result_ok(Value::Nil)),
                    Err(error) => Ok(result_err(&file_error(&error, &path, "mkdir"))),
                }
            }
            "remove_file" => {
                let path = needs_text("remove_file", args, 0, line)?.to_string();
                match std::fs::remove_file(&path) {
                    Ok(()) => Ok(result_ok(Value::Nil)),
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(result_ok(Value::Nil)),
                    Err(error) => Ok(result_err(&file_error(&error, &path, "unlink"))),
                }
            }
            "rename_file" => {
                let from = needs_text("rename_file", args, 0, line)?.to_string();
                let to = needs_text("rename_file", args, 1, line)?.to_string();
                match std::fs::rename(&from, &to) {
                    Ok(()) => Ok(result_ok(Value::Nil)),
                    Err(error) => Ok(result_err(&format!("{}, rename '{}' -> '{}'", describe_io(&error), from, to))),
                }
            }
            "file_size" => {
                let path = needs_text("file_size", args, 0, line)?.to_string();
                match std::fs::metadata(&path) {
                    Ok(metadata) => Ok(result_ok(Value::Number(metadata.len() as f64))),
                    Err(error) => Ok(result_err(&file_error(&error, &path, "stat"))),
                }
            }
            "run" => {
                let words = match args.first() {
                    Some(Value::List(items)) => {
                        let items = items.borrow();
                        let mut words = Vec::with_capacity(items.len());
                        for item in items.iter() {
                            match item {
                                Value::Text(word) => words.push(word.to_string()),
                                _ => return Err(format!("run() needs every word to be a string at line {line}")),
                            }
                        }
                        words
                    }
                    _ => return Err(format!("run() needs a list of words to run at line {line}")),
                };
                if words.is_empty() {
                    return Err(format!("run() needs a program to run at line {line}"));
                }
                let budget = needs_number("run", args, 1, line)?;
                if budget < 0.0 {
                    return Err(format!("run() needs a time limit in milliseconds at line {line}"));
                }
                Ok(run_program(&words, budget as u64))
            }
            "env" => match args.first() {
                Some(Value::Text(name)) => Ok(match std::env::var(name.as_str()) {
                    Ok(value) => text(&value),
                    Err(_) => Value::Nil,
                }),
                _ => Err(format!("env() needs a name string at line {line}")),
            },
            "http_get_bytes_for" => {
                let url = url_of("http_get_bytes_for", args, line)?;
                let headers = header_pairs(args.get(1), line)?;
                let budget = match budget_of("http_get_bytes_for", args, 2, line) {
                    Ok(budget) => budget,
                    Err(message) => return Ok(result_err(&message)),
                };
                Ok(http_answer(crate::http::request("GET", &url, &headers, None, budget), true))
            }
            "http_post_bytes_for" => {
                let url = url_of("http_post_bytes_for", args, line)?;
                let headers = header_pairs(args.get(1), line)?;
                let body = needs_bytes("http_post_bytes_for", args, 2, line)?;
                let budget = match budget_of("http_post_bytes_for", args, 3, line) {
                    Ok(budget) => budget,
                    Err(message) => return Ok(result_err(&message)),
                };
                Ok(http_answer(crate::http::request("POST", &url, &headers, Some(body.as_slice()), budget), true))
            }
            "http_get" => {
                let url = url_of("http_get", args, line)?;
                let headers = header_pairs(args.get(1), line)?;
                Ok(http_answer(crate::http::request("GET", &url, &headers, None, crate::http::DEFAULT_TIMEOUT_MS), false))
            }
            "http_post" => {
                let url = url_of("http_post", args, line)?;
                let body = match args.get(1) {
                    Some(value) => format_value(value).into_bytes(),
                    None => return Err(format!("http_post() needs a body at line {line}")),
                };
                let headers = header_pairs(args.get(2), line)?;
                Ok(http_answer(crate::http::request("POST", &url, &headers, Some(&body), crate::http::DEFAULT_TIMEOUT_MS), false))
            }
            "http_get_bytes" => {
                let url = url_of("http_get_bytes", args, line)?;
                let headers = header_pairs(args.get(1), line)?;
                Ok(http_answer(crate::http::request("GET", &url, &headers, None, crate::http::DEFAULT_TIMEOUT_MS), true))
            }
            "http_post_bytes" => {
                let url = url_of("http_post_bytes", args, line)?;
                let headers = header_pairs(args.get(1), line)?;
                let body = needs_bytes("http_post_bytes", args, 2, line)?;
                Ok(http_answer(crate::http::request("POST", &url, &headers, Some(body.as_slice()), crate::http::DEFAULT_TIMEOUT_MS), true))
            }
            "serve" => {
                if !self.serving {
                    return Err(format!("serve() needs the moss server: run moss-rs --serve yourprogram.json at line {line}"));
                }
                let port = match args.first() {
                    Some(Value::Number(number)) => *number as u16,
                    _ => return Err(format!("serve() needs a port number at line {line}")),
                };
                let handler = match args.get(1) {
                    Some(Value::Function(closure)) => Value::Function(closure.clone()),
                    _ => return Err(format!("serve() needs a handler function at line {line}")),
                };
                self.serve_calls.push((port, handler));
                Ok(Value::Nil)
            }
            other => Err(no_host(other, line)),
        }
    }
}

fn url_of(name: &str, args: &[Value], line: u32) -> Result<String, String> {
    match args.first() {
        Some(Value::Text(content)) => Ok(content.to_string()),
        Some(other) => Ok(format_value(other)),
        None => Err(format!("{name}() needs a URL at line {line}")),
    }
}

fn budget_of(name: &str, args: &[Value], at: usize, line: u32) -> Result<u64, String> {
    match args.get(at) {
        Some(Value::Number(number)) if *number >= 1000.0 => Ok(*number as u64),
        _ => Err(format!("{name}() needs a time limit in milliseconds, at least 1000 at line {line}")),
    }
}

fn header_pairs(value: Option<&Value>, line: u32) -> Result<Vec<(String, String)>, String> {
    match value {
        None | Some(Value::Nil) => Ok(Vec::new()),
        Some(Value::Map(map)) => Ok(map.borrow().entries.iter().map(|(key, item)| (key.clone(), format_value(item))).collect()),
        Some(_) => Err(format!("http headers must be a map at line {line}")),
    }
}

fn http_answer(answer: Result<crate::http::Answer, String>, binary: bool) -> Value {
    let answer = match answer {
        Ok(answer) => answer,
        Err(message) => return result_err(&message),
    };
    let mut names: Vec<String> = Vec::new();
    let mut joined: Vec<(String, String)> = Vec::new();
    for (name, value) in &answer.headers {
        match names.iter().position(|known| known == name) {
            Some(at) => {
                let previous = joined[at].1.clone();
                joined[at].1 = format!("{previous}, {value}");
            }
            None => {
                names.push(name.clone());
                joined.push((name.clone(), value.clone()));
            }
        }
    }
    let mut headers = MapValue::new();
    for (name, value) in joined {
        headers.set(name, text(&value));
    }
    let mut entries: Vec<(String, Value)> = vec![("status".to_string(), Value::Number(answer.status as f64))];
    if binary {
        entries.push(("body".to_string(), Value::Bytes(Rc::new(answer.body))));
    } else {
        entries.push(("body".to_string(), text(&String::from_utf8_lossy(&answer.body).to_string())));
    }
    entries.push(("headers".to_string(), Value::Map(Rc::new(RefCell::new(headers)))));
    result_ok(map_value(entries))
}

pub fn serve_main(text: &str, argv: Vec<String>, workers: usize) -> Result<(), String> {
    let program = crate::bytecode::decode(text)?;
    let mut machine = Machine {
        output: Vec::new(),
        steps: 0,
        max_steps: 500_000_000,
        argv,
        serve_calls: Vec::new(),
        serving: true,
    };
    machine.execute(program.main.clone(), program.constants.clone())?;
    for line in &machine.output {
        println!("{line}");
    }
    if machine.serve_calls.is_empty() {
        return Err("this program never called serve(), so there is nothing to listen on".to_string());
    }
    if machine.serve_calls.len() > 1 {
        return Err("the rust engine serves one port at a time, and this program called serve() more than once".to_string());
    }
    let (port, handler) = machine.serve_calls[0].clone();
    let handler = match handler {
        Value::Function(closure) => closure,
        _ => return Err("serve() needs a handler function".to_string()),
    };
    let count = if workers > 0 { workers.min(32) } else { 2 };
    let listener = std::net::TcpListener::bind(("0.0.0.0", port)).map_err(|error| format!("cannot listen on port {port}: {error}"))?;
    let listener = std::sync::Arc::new(listener);
    let (sender, receiver) = std::sync::mpsc::channel::<Result<(), String>>();
    for _ in 1..count {
        let text = text.to_string();
        let listener = listener.clone();
        let sender = sender.clone();
        std::thread::spawn(move || match worker_machine(&text) {
            Ok((mut machine, handler, constants)) => {
                let _ = sender.send(Ok(()));
                serve_connections(listener, &mut machine, handler, constants);
            }
            Err(error) => {
                let _ = sender.send(Err(error));
            }
        });
    }
    drop(sender);
    for _ in 1..count {
        match receiver.recv() {
            Ok(Ok(())) => {}
            Ok(Err(error)) => return Err(error),
            Err(_) => break,
        }
    }
    println!("moss: listening on http://localhost:{port} with {count} worker(s)");
    serve_connections(listener, &mut machine, handler, program.constants.clone());
    Ok(())
}

fn worker_machine(text: &str) -> Result<(Machine, Rc<Closure>, Rc<Vec<Constant>>), String> {
    let program = crate::bytecode::decode(text)?;
    let mut machine = Machine {
        output: Vec::new(),
        steps: 0,
        max_steps: 500_000_000,
        argv: Vec::new(),
        serve_calls: Vec::new(),
        serving: true,
    };
    machine.execute(program.main.clone(), program.constants.clone())?;
    let handler = match machine.serve_calls.first() {
        Some((_, value)) => value.clone(),
        None => return Err("this program never called serve(), so there is nothing to listen on".to_string()),
    };
    match handler {
        Value::Function(closure) => Ok((machine, closure, program.constants.clone())),
        _ => Err("serve() needs a handler function".to_string()),
    }
}

fn serve_connections(listener: std::sync::Arc<std::net::TcpListener>, machine: &mut Machine, handler: Rc<Closure>, constants: Rc<Vec<Constant>>) {
    for incoming in listener.incoming() {
        let mut stream = match incoming {
            Ok(stream) => stream,
            Err(_) => continue,
        };
        let request = match crate::serve::read_request(&stream) {
            Ok(request) => request,
            Err(_) => {
                let _ = crate::serve::write_response(&mut stream, 400, "text/plain; charset=utf-8", None, "moss: the request could not be read");
                continue;
            }
        };
        let message = request_value(&request);
        machine.steps = 0;
        machine.max_steps = 20_000_000;
        match machine.call_closure(handler.clone(), vec![message], &constants) {
            Ok(reply) => {
                let (status, body, content_type, location) = read_reply(&reply);
                let _ = crate::serve::write_response(&mut stream, status, &content_type, location.as_deref(), &body);
            }
            Err(error) => {
                let _ = crate::serve::write_response(&mut stream, 500, "text/plain; charset=utf-8", None, &format!("moss: {error}"));
            }
        }
    }
}

fn request_value(request: &crate::serve::Request) -> Value {
    let mut query = MapValue::new();
    for (name, value) in &request.query {
        query.set(name.clone(), text(value));
    }
    let mut headers = MapValue::new();
    for (name, value) in &request.headers {
        headers.set(name.clone(), text(value));
    }
    map_value(vec![
        ("method".to_string(), text(&request.method)),
        ("path".to_string(), text(&request.path)),
        ("query".to_string(), Value::Map(Rc::new(RefCell::new(query)))),
        ("headers".to_string(), Value::Map(Rc::new(RefCell::new(headers)))),
        ("body".to_string(), text(&request.body)),
    ])
}

fn read_reply(reply: &Value) -> (u16, String, String, Option<String>) {
    let map = match reply {
        Value::Map(map) => map.borrow(),
        _ => return (200, String::new(), "text/html; charset=utf-8".to_string(), None),
    };
    let status = match map.get("status") {
        Some(Value::Number(number)) => number as u16,
        _ => 200,
    };
    let body = match map.get("body") {
        Some(value) => format_value(&value),
        None => String::new(),
    };
    let content_type = match map.get("type") {
        Some(Value::Text(content)) => content.to_string(),
        _ => "text/html; charset=utf-8".to_string(),
    };
    let location = match map.get("location") {
        Some(Value::Text(content)) => Some(content.to_string()),
        _ => None,
    };
    (status, body, content_type, location)
}

fn needs_bytes(name: &str, args: &[Value], at: usize, line: u32) -> Result<Rc<Vec<u8>>, String> {
    match args.get(at) {
        Some(Value::Bytes(data)) => Ok(data.clone()),
        Some(other) => Err(format!("{name}() needs bytes and is given a {} at line {line}", type_name(other))),
        None => Err(format!("{name}() needs bytes and is given nil at line {line}")),
    }
}

fn run_program(words: &[String], budget_ms: u64) -> Value {
    use std::io::Read;
    use std::process::{Command, Stdio};
    let mut command = Command::new(&words[0]);
    command.args(&words[1..]).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => {
            if error.kind() == std::io::ErrorKind::NotFound {
                return result_err(&format!("there is no program at {}", words[0]));
            }
            return result_ok(map_value(vec![
                ("status".to_string(), Value::Number(-1.0)),
                ("timed_out".to_string(), Value::Bool(false)),
                ("stdout".to_string(), Value::Bytes(Rc::new(Vec::new()))),
                ("stderr".to_string(), Value::Bytes(Rc::new(Vec::new()))),
            ]));
        }
    };
    let mut out_pipe = child.stdout.take();
    let mut err_pipe = child.stderr.take();
    let out_reader = std::thread::spawn(move || {
        let mut buffer = Vec::new();
        if let Some(pipe) = out_pipe.as_mut() {
            let _ = pipe.read_to_end(&mut buffer);
        }
        buffer
    });
    let err_reader = std::thread::spawn(move || {
        let mut buffer = Vec::new();
        if let Some(pipe) = err_pipe.as_mut() {
            let _ = pipe.read_to_end(&mut buffer);
        }
        buffer
    });
    let started = std::time::Instant::now();
    let mut timed_out = false;
    let mut status = -1.0;
    loop {
        match child.try_wait() {
            Ok(Some(answer)) => {
                status = answer.code().map(|code| code as f64).unwrap_or(-1.0);
                break;
            }
            Ok(None) => {}
            Err(_) => break,
        }
        if started.elapsed().as_millis() as u64 >= budget_ms {
            timed_out = true;
            let _ = child.kill();
            let _ = child.wait();
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(2));
    }
    let out = out_reader.join().unwrap_or_default();
    let err = err_reader.join().unwrap_or_default();
    if timed_out {
        status = -1.0;
    }
    result_ok(map_value(vec![
        ("status".to_string(), Value::Number(status)),
        ("timed_out".to_string(), Value::Bool(timed_out)),
        ("stdout".to_string(), Value::Bytes(Rc::new(out))),
        ("stderr".to_string(), Value::Bytes(Rc::new(err))),
    ]))
}

fn describe_io(error: &std::io::Error) -> String {
    match error.kind() {
        std::io::ErrorKind::NotFound => "ENOENT: no such file or directory".to_string(),
        std::io::ErrorKind::PermissionDenied => "EACCES: permission denied".to_string(),
        std::io::ErrorKind::AlreadyExists => "EEXIST: file already exists".to_string(),
        _ => format!("{error}"),
    }
}

fn file_error(error: &std::io::Error, path: &str, operation: &str) -> String {
    format!("{}, {operation} '{path}'", describe_io(error))
}

fn response(status: f64, body: &str, content_type: &str) -> Value {
    map_value(vec![
        ("status".to_string(), Value::Number(status)),
        ("body".to_string(), text(body)),
        ("type".to_string(), text(content_type)),
    ])
}

fn from_json(value: &crate::json::Json) -> Value {
    use crate::json::Json;
    match value {
        Json::Null => Value::Nil,
        Json::Bool(flag) => Value::Bool(*flag),
        Json::Number(number) => Value::Number(*number),
        Json::Text(content) => text(content),
        Json::Array(items) => list(items.iter().map(from_json).collect()),
        Json::Object(entries) => {
            let mut map = MapValue::new();
            for (key, item) in entries {
                map.set(key.clone(), from_json(item));
            }
            Value::Map(Rc::new(RefCell::new(map)))
        }
    }
}

fn to_json(value: &Value) -> crate::json::Json {
    use crate::json::Json;
    match value {
        Value::Nil => Json::Null,
        Value::Bool(flag) => Json::Bool(*flag),
        Value::Number(number) => Json::Number(*number),
        Value::Text(content) => Json::Text(content.to_string()),
        Value::List(items) => Json::Array(items.borrow().iter().map(to_json).collect()),
        Value::Map(map) => Json::Object(
            map.borrow()
                .entries
                .iter()
                .map(|(key, item)| (key.clone(), to_json(item)))
                .collect(),
        ),
        other => Json::Text(format_value(other)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bytecode;

    fn execute(source: &str) -> Result<Vec<String>, String> {
        let program = bytecode::decode(source)?;
        run(program, 1_000_000)
    }

    #[test]
    fn prints_a_constant() {
        let output = execute("{\"code\":[[\"CONST\",0],[\"PRINT\",null],[\"HALT\",null]],\"constants\":[\"hello\"],\"lines\":[1,1,1]}")
            .expect("the program runs");
        assert_eq!(output, vec!["hello".to_string()]);
    }

    #[test]
    fn adds_numbers_and_calls_a_function() {
        let text = "{\"code\":[[\"CLOSURE\",0],[\"CONST\",1],[\"CALL\",1],[\"PRINT\",null],[\"HALT\",null]],\"constants\":[{\"name\":\"double\",\"arity\":1,\"params\":[\"n\"],\"code\":[[\"GET\",2],[\"CONST\",3],[\"MUL\",null],[\"RETURN\",null]],\"lines\":[1,1,1,1]},21,\"n\",2],\"lines\":[1,1,1,1,1]}";
        let output = execute(text).expect("the program runs");
        assert_eq!(output, vec!["42".to_string()]);
    }

    #[test]
    fn keeps_maps_in_the_order_they_were_built() {
        let text = "{\"code\":[[\"CONST\",0],[\"CONST\",1],[\"CONST\",2],[\"CONST\",3],[\"BUILD_MAP\",2],[\"PRINT\",null],[\"HALT\",null]],\"constants\":[\"b\",1,\"a\",2],\"lines\":[1,1,1,1,1,1,1]}";
        let output = execute(text).expect("the program runs");
        assert_eq!(output, vec!["{b: 1, a: 2}".to_string()]);
    }
}
