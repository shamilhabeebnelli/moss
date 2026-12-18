use crate::ast::{Expr, Located, Stmt};
use crate::resolver::{Resolver, Slot};
use crate::lexer;
use crate::parser::Parser;
use std::cell::RefCell;
use std::collections::HashMap;
use std::fmt;
use std::path::{Path, PathBuf};
use std::rc::{Rc, Weak};

#[derive(Clone)]
pub enum Value {
    Nil,
    Number(f64),
    Text(String),
    Bool(bool),
    List(Rc<RefCell<Vec<Value>>>),
    Map(Rc<RefCell<MapValue>>),
    Function(Rc<Function>),
    Builtin(&'static str),
}

pub struct MapValue {
    pub entries: Vec<(String, Value)>,
    pub index: HashMap<String, usize>,
}

impl MapValue {
    pub fn new() -> Self {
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

pub struct Function {
    pub name: String,
    pub params: Vec<(String, usize)>,
    pub body: Vec<Located>,
    pub closure: Rc<RefCell<Env>>,
    pub table: Rc<Vec<Option<Slot>>>,
}

impl fmt::Display for Value {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Value::Nil => write!(formatter, "nil"),
            Value::Number(number) => {
                if number.fract() == 0.0 && number.abs() < 1e15 {
                    write!(formatter, "{}", *number as i64)
                } else {
                    write!(formatter, "{number}")
                }
            }
            Value::Text(text) => write!(formatter, "{text}"),
            Value::Bool(value) => write!(formatter, "{value}"),
            Value::List(items) => {
                let rendered: Vec<String> = items.borrow().iter().map(|item| item.to_string()).collect();
                write!(formatter, "[{}]", rendered.join(", "))
            }
            Value::Map(entries) => {
                let rendered: Vec<String> = entries
                    .borrow()
                    .entries
                    .iter()
                    .map(|(key, value)| format!("{key}: {value}"))
                    .collect();
                write!(formatter, "{{{}}}", rendered.join(", "))
            }
            Value::Function(function) => write!(formatter, "<fn {}>", function.name),
            Value::Builtin(name) => write!(formatter, "<fn {name}>"),
        }
    }
}

pub struct Env {
    parent: Option<Rc<RefCell<Env>>>,
    vars: Vec<Option<Value>>,
}

impl Env {
    pub fn new(parent: Option<Rc<RefCell<Env>>>) -> Rc<RefCell<Env>> {
        Rc::new(RefCell::new(Env { parent, vars: Vec::new() }))
    }

    fn define(scope: &Rc<RefCell<Env>>, index: usize, value: Value) {
        let mut scope = scope.borrow_mut();
        if index >= scope.vars.len() {
            scope.vars.resize(index + 1, None);
        }
        scope.vars[index] = Some(value);
    }

    fn read(scope: &Rc<RefCell<Env>>, depth: usize, index: usize) -> Option<Value> {
        let mut current = scope.clone();
        for _ in 0..depth {
            let next = current.borrow().parent.clone();
            match next {
                Some(parent) => current = parent,
                None => return None,
            }
        }
        let borrow = current.borrow();
        borrow.vars.get(index).and_then(|slot| slot.clone())
    }

    fn write(scope: &Rc<RefCell<Env>>, depth: usize, index: usize, value: Value) -> bool {
        let mut current = scope.clone();
        for _ in 0..depth {
            let next = current.borrow().parent.clone();
            match next {
                Some(parent) => current = parent,
                None => return false,
            }
        }
        let mut borrow = current.borrow_mut();
        if index >= borrow.vars.len() {
            borrow.vars.resize(index + 1, None);
        }
        borrow.vars[index] = Some(value);
        true
    }

}

enum Flow {
    Normal,
    Return(Value),
    Break,
    Continue,
}

const PROPAGATE: &str = "\u{1}propagate";

enum Tracked {
    List(Weak<RefCell<Vec<Value>>>),
    Map(Weak<RefCell<MapValue>>),
}

fn mark_value(value: &Value, marked: &mut Vec<usize>, ids: &HashMap<usize, usize>) {
    let address = match value {
        Value::List(items) => Rc::as_ptr(items) as *const u8 as usize,
        Value::Map(entries) => Rc::as_ptr(entries) as *const u8 as usize,
        Value::Function(function) => Rc::as_ptr(function) as *const u8 as usize,
        _ => return,
    };
    let Some(id) = ids.get(&address).copied() else { return };
    if marked.contains(&id) {
        return;
    }
    marked.push(id);
    match value {
        Value::List(items) => {
            for item in items.borrow().iter() {
                mark_value(item, marked, ids);
            }
        }
        Value::Map(entries) => {
            for (_, item) in entries.borrow().entries.iter() {
                mark_value(item, marked, ids);
            }
        }
        Value::Function(function) => mark_env(&function.closure, marked, ids),
        _ => {}
    }
}

fn mark_env(scope: &Rc<RefCell<Env>>, marked: &mut Vec<usize>, ids: &HashMap<usize, usize>) {
    let mut current = Some(scope.clone());
    while let Some(scope) = current {
        let borrow = scope.borrow();
        for slot in borrow.vars.iter().flatten() {
            mark_value(slot, marked, ids);
        }
        current = borrow.parent.clone();
    }
}

pub struct Machine {
    pub output: Vec<String>,
    propagated: Option<Value>,
    globals: Rc<RefCell<Env>>,
    base: PathBuf,
    modules: HashMap<PathBuf, Value>,
    table: Rc<Vec<Option<Slot>>>,
    tracked: Vec<Tracked>,
    ids: HashMap<usize, usize>,
    allocated: usize,
    threshold: usize,
    pinned: Vec<Value>,
    collections: usize,
}

impl Machine {
    pub fn new(base: PathBuf) -> Self {
        Machine {
            output: Vec::new(),
            propagated: None,
            globals: Env::new(None),
            base,
            modules: HashMap::new(),
            table: Rc::new(Vec::new()),
            tracked: Vec::new(),
            ids: HashMap::new(),
            allocated: 0,
            threshold: 4000,
            pinned: Vec::new(),
            collections: 0,
        }
    }

    fn track_list(&mut self, items: Vec<Value>) -> Value {
        let value = Rc::new(RefCell::new(items));
        self.register(Rc::as_ptr(&value) as *const u8 as usize, Tracked::List(Rc::downgrade(&value)));
        Value::List(value)
    }

    fn track_map(&mut self, map: MapValue) -> Value {
        let value = Rc::new(RefCell::new(map));
        self.register(Rc::as_ptr(&value) as *const u8 as usize, Tracked::Map(Rc::downgrade(&value)));
        Value::Map(value)
    }

    fn register(&mut self, address: usize, entry: Tracked) {
        let id = self.tracked.len();
        self.tracked.push(entry);
        self.ids.insert(address, id);
        self.allocated += 1;
    }

    fn collect(&mut self, scope: &Rc<RefCell<Env>>) -> usize {
        let mut marked = Vec::new();
        mark_env(&self.globals, &mut marked, &self.ids);
        mark_env(scope, &mut marked, &self.ids);
        for value in self.pinned.clone() {
            mark_value(&value, &mut marked, &self.ids);
        }
        let mut survivors = Vec::new();
        let mut ids = HashMap::new();
        let mut freed = 0;
        for id in 0..self.tracked.len() {
            let address = match &self.tracked[id] {
                Tracked::List(items) => items.upgrade().map(|items| Rc::as_ptr(&items) as *const u8 as usize),
                Tracked::Map(entries) => entries.upgrade().map(|entries| Rc::as_ptr(&entries) as *const u8 as usize),
            };
            let Some(address) = address else { continue };
            if marked.contains(&id) {
                ids.insert(address, survivors.len());
                survivors.push(std::mem::replace(&mut self.tracked[id], Tracked::List(Weak::new())));
                continue;
            }
            match &self.tracked[id] {
                Tracked::List(items) => {
                    if let Some(items) = items.upgrade() {
                        items.borrow_mut().clear();
                        freed += 1;
                    }
                }
                Tracked::Map(entries) => {
                    if let Some(entries) = entries.upgrade() {
                        let mut borrow = entries.borrow_mut();
                        borrow.entries.clear();
                        borrow.index.clear();
                        freed += 1;
                    }
                }
            }
        }
        self.tracked = survivors;
        self.ids = ids;
        self.allocated = 0;
        self.collections += 1;
        freed
    }

    fn maybe_collect(&mut self, scope: &Rc<RefCell<Env>>) {
        if self.allocated < self.threshold {
            return;
        }
        self.collect(scope);
    }

    fn slot_of(&self, id: usize) -> Option<Slot> {
        self.table.get(id).copied().flatten()
    }

    fn resolve(&self, path: &str) -> PathBuf {
        let wanted = Path::new(path);
        if wanted.is_absolute() {
            return wanted.to_path_buf();
        }
        let joined = self.base.join(wanted);
        std::fs::canonicalize(&joined).unwrap_or(joined)
    }

    fn load_module(&mut self, path: &str) -> Result<Value, String> {
        let resolved = self.resolve(path);
        if let Some(module) = self.modules.get(&resolved) {
            return Ok(module.clone());
        }
        let source = std::fs::read_to_string(&resolved)
            .map_err(|error| format!("cannot read {}: {error}", resolved.display()))?;
        let tokens = lexer::tokenize(&source)?;
        let mut parser = Parser::new(tokens);
        let program = parser.program()?;
        let mut resolver = Resolver::new(parser.ids_used());
        resolver.program(&program);
        let outer = std::mem::replace(&mut self.table, Rc::new(resolver.table));
        let directory = resolved.parent().unwrap_or_else(|| Path::new(".")).to_path_buf();
        let parent_base = std::mem::replace(&mut self.base, directory);
        let scope = Env::new(None);
        let exports = Rc::new(RefCell::new(MapValue::new()));
        self.modules.insert(resolved.clone(), Value::Map(exports.clone()));
        let loaded = (|| -> Result<(), String> {
            for statement in &program {
                match &statement.kind {
                    Stmt::ExportFunction { name, id, params, body, .. } => {
                        let function = Function {
                            name: name.clone(),
                            params: params.iter().map(|(param, _, param_id)| (param.clone(), *param_id)).collect(),
                            body: body.clone(),
                            closure: scope.clone(),
                            table: self.table.clone(),
                        };
                        let value = Value::Function(Rc::new(function));
                        if let Some(slot) = self.slot_of(*id) {
                            Env::define(&scope, slot.index, value.clone());
                        }
                        exports.borrow_mut().set(name.clone(), value);
                    }
                    _ => {
                        self.execute(&statement.kind, scope.clone())?;
                    }
                }
            }
            Ok(())
        })();
        self.table = outer;
        self.base = parent_base;
        if let Err(error) = loaded {
            self.modules.remove(&resolved);
            return Err(error);
        }
        let module = Value::Map(exports);
        self.modules.insert(resolved, module.clone());
        Ok(module)
    }

    pub fn run(&mut self, program: &[Located], ids: usize) -> Result<(), String> {
        let mut resolver = Resolver::new(ids);
        resolver.program(program);
        self.table = Rc::new(resolver.table);
        let globals = self.globals.clone();
        self.execute_block(program, globals)
    }

    fn execute_block(&mut self, statements: &[Located], scope: Rc<RefCell<Env>>) -> Result<(), String> {
        for statement in statements {
            if let Flow::Return(value) = self.execute(&statement.kind, scope.clone())? {
                return Err(format!("return outside a function: {value}"));
            }
        }
        Ok(())
    }

    fn execute(&mut self, statement: &Stmt, scope: Rc<RefCell<Env>>) -> Result<Flow, String> {
        match statement {
            Stmt::Let { name, id, value, .. } => {
                let value = match value {
                    Some(expression) => self.evaluate(expression, scope.clone())?,
                    None => Value::Nil,
                };
                let index = self.slot_of(*id).map(|slot| slot.index).ok_or_else(|| format!("cannot bind {name}"))?;
                Env::define(&scope, index, value);
                Ok(Flow::Normal)
            }
            Stmt::Function { name, id, params, body, .. } => {
                let function = Function {
                    name: name.clone(),
                    params: params.iter().map(|(param, _, param_id)| (param.clone(), *param_id)).collect(),
                    body: body.clone(),
                    closure: scope.clone(),
                    table: self.table.clone(),
                };
                let index = self.slot_of(*id).map(|slot| slot.index).ok_or_else(|| format!("cannot bind {name}"))?;
                Env::define(&scope, index, Value::Function(Rc::new(function)));
                Ok(Flow::Normal)
            }
            Stmt::Print(expression) => {
                let value = self.evaluate(expression, scope)?;
                self.output.push(value.to_string());
                Ok(Flow::Normal)
            }
            Stmt::Expression(expression) => {
                self.evaluate(expression, scope)?;
                Ok(Flow::Normal)
            }
            Stmt::If { condition, then_body, else_body } => {
                let value = self.evaluate(condition, scope.clone())?;
                let inner = Env::new(Some(scope));
                if truthy(&value) {
                    self.run_in(then_body, inner)
                } else {
                    self.run_in(else_body, inner)
                }
            }
            Stmt::While { condition, body } => {
                loop {
                    let value = self.evaluate(condition, scope.clone())?;
                    if !truthy(&value) {
                        return Ok(Flow::Normal);
                    }
                    let inner = Env::new(Some(scope.clone()));
                    self.maybe_collect(&inner);
                    match self.run_in(body, inner)? {
                        Flow::Break => return Ok(Flow::Normal),
                        Flow::Return(value) => return Ok(Flow::Return(value)),
                        _ => {}
                    }
                }
            }
            Stmt::For { name, id, iterable, body } => {
                let value = self.evaluate(iterable, scope.clone())?;
                let items: Vec<Value> = match value {
                    Value::List(items) => items.borrow().clone(),
                    Value::Text(text) => text.chars().map(|character| Value::Text(character.to_string())).collect(),
                    other => return Err(format!("cannot loop over a {other}")),
                };
                let inner = Env::new(Some(scope.clone()));
                let index = self.slot_of(*id).map(|slot| slot.index).ok_or_else(|| format!("cannot bind {name}"))?;
                self.pinned.push(Value::List(Rc::new(RefCell::new(items.clone()))));
                for item in items {
                    self.maybe_collect(&inner);
                    Env::define(&inner, index, item);
                    match self.run_in(body, inner.clone())? {
                        Flow::Break => return Ok(Flow::Normal),
                        Flow::Return(value) => return Ok(Flow::Return(value)),
                        _ => {}
                    }
                }
                Ok(Flow::Normal)
            }
            Stmt::Return(value) => {
                let value = match value {
                    Some(expression) => self.evaluate(expression, scope)?,
                    None => Value::Nil,
                };
                Ok(Flow::Return(value))
            }
            Stmt::Break => Ok(Flow::Break),
            Stmt::Continue => Ok(Flow::Continue),
            Stmt::Block(statements) => {
                let inner = Env::new(Some(scope));
                self.run_in(statements, inner)
            }
            Stmt::Module { .. } => Ok(Flow::Normal),
            Stmt::ExportFunction { name, id, params, body, .. } => {
                let function = Function {
                    name: name.clone(),
                    params: params.iter().map(|(param, _, param_id)| (param.clone(), *param_id)).collect(),
                    body: body.clone(),
                    closure: scope.clone(),
                    table: self.table.clone(),
                };
                let index = self.slot_of(*id).map(|slot| slot.index).ok_or_else(|| format!("cannot bind {name}"))?;
                Env::define(&scope, index, Value::Function(Rc::new(function)));
                Ok(Flow::Normal)
            }
            Stmt::Import { path, alias, id } => {
                let module = self.load_module(path)?;
                let index = self.slot_of(*id).map(|slot| slot.index).ok_or_else(|| format!("cannot bind {alias}"))?;
                Env::define(&scope, index, module);
                Ok(Flow::Normal)
            }
            Stmt::Use { path } => {
                let resolved = self.resolve(path);
                let source = std::fs::read_to_string(&resolved)
                    .map_err(|error| format!("cannot read {}: {error}", resolved.display()))?;
                let tokens = lexer::tokenize(&source)?;
                let mut parser = Parser::new(tokens);
                let program = parser.program()?;
                self.run_in(&program, scope)
            }
        }
    }

    fn run_in(&mut self, statements: &[Located], scope: Rc<RefCell<Env>>) -> Result<Flow, String> {
        for statement in statements {
            match self.execute(&statement.kind, scope.clone())? {
                Flow::Normal => {}
                other => return Ok(other),
            }
        }
        Ok(Flow::Normal)
    }

    fn evaluate(&mut self, expression: &Expr, scope: Rc<RefCell<Env>>) -> Result<Value, String> {
        match expression {
            Expr::Number(value) => Ok(Value::Number(*value)),
            Expr::Text(text) => Ok(Value::Text(text.clone())),
            Expr::Bool(value) => Ok(Value::Bool(*value)),
            Expr::Nil => Ok(Value::Nil),
            Expr::Name { name, id } => {
                if let Some(slot) = self.slot_of(*id) {
                    if let Some(value) = Env::read(&scope, slot.depth, slot.index) {
                        return Ok(value);
                    }
                }
                if is_builtin(name) {
                    return Ok(Value::Builtin(builtin_name(name)));
                }
                Err(format!("undefined name {name}"))
            }
            Expr::List(items) => {
                let mut values = Vec::new();
                for item in items {
                    values.push(self.evaluate(item, scope.clone())?);
                }
                Ok(self.track_list(values))
            }
            Expr::Map(entries) => {
                let mut values = MapValue::new();
                for (key, item) in entries {
                    values.set(key.clone(), self.evaluate(item, scope.clone())?);
                }
                Ok(self.track_map(values))
            }
            Expr::Try(inner) => {
                let value = self.evaluate(inner, scope)?;
                match &value {
                    Value::Map(entries) => {
                        let entries = entries.borrow();
                        match entries.get("ok") {
                            Some(Value::Bool(true)) => Ok(entries.get("value").unwrap_or(Value::Nil)),
                            Some(Value::Bool(false)) => {
                                drop(entries);
                                self.propagated = Some(value);
                                Err(PROPAGATE.to_string())
                            }
                            _ => Err("? needs a result value".to_string()),
                        }
                    }
                    _ => Err("? needs a result value".to_string()),
                }
            }
            Expr::Lambda { params, body, .. } => {
                let function = Function {
                    name: "<lambda>".to_string(),
                    params: params.iter().map(|(param, _, param_id)| (param.clone(), *param_id)).collect(),
                    body: body.clone(),
                    closure: scope,
                    table: self.table.clone(),
                };
                Ok(Value::Function(Rc::new(function)))
            }
            Expr::Range { from, to } => {
                let start = match self.evaluate(from, scope.clone())? {
                    Value::Number(number) => number as i64,
                    other => return Err(format!("a range needs numbers, got a {other}")),
                };
                let end = match self.evaluate(to, scope)? {
                    Value::Number(number) => number as i64,
                    other => return Err(format!("a range needs numbers, got a {other}")),
                };
                let mut items = Vec::new();
                let mut value = start;
                while value < end {
                    items.push(Value::Number(value as f64));
                    value += 1;
                }
                Ok(self.track_list(items))
            }
            Expr::Binary { op, left, right } => {
                if op == "&&" {
                    let left = self.evaluate(left, scope.clone())?;
                    if !truthy(&left) {
                        return Ok(Value::Bool(false));
                    }
                    let right = self.evaluate(right, scope)?;
                    return Ok(Value::Bool(truthy(&right)));
                }
                if op == "||" {
                    let left = self.evaluate(left, scope.clone())?;
                    if truthy(&left) {
                        return Ok(Value::Bool(true));
                    }
                    let right = self.evaluate(right, scope)?;
                    return Ok(Value::Bool(truthy(&right)));
                }
                let left = self.evaluate(left, scope.clone())?;
                let right = self.evaluate(right, scope)?;
                binary(op, left, right)
            }
            Expr::Unary { op, value } => {
                let value = self.evaluate(value, scope)?;
                match op.as_str() {
                    "!" => Ok(Value::Bool(!truthy(&value))),
                    "-" => match value {
                        Value::Number(number) => Ok(Value::Number(-number)),
                        other => Err(format!("cannot negate a {other}")),
                    },
                    _ => Err(format!("unknown unary {op}")),
                }
            }
            Expr::Call { callee, args } => {
                let target = self.evaluate(callee, scope.clone())?;
                let mut values = Vec::new();
                for argument in args {
                    values.push(self.evaluate(argument, scope.clone())?);
                }
                self.call(target, values)
            }
            Expr::Index { object, index } => {
                let object = self.evaluate(object, scope.clone())?;
                let index = self.evaluate(index, scope)?;
                index_get(object, index)
            }
            Expr::Member { object, name } => {
                let object = self.evaluate(object, scope)?;
                match object {
                    Value::Map(entries) => Ok(entries.borrow().get(name).unwrap_or(Value::Nil)),
                    other => Err(format!("cannot read .{name} from a {other}")),
                }
            }
            Expr::IndexAssign { object, index, value } => {
                let object = self.evaluate(object, scope.clone())?;
                let index = self.evaluate(index, scope.clone())?;
                let value = self.evaluate(value, scope)?;
                match (&object, &index) {
                    (Value::List(items), Value::Number(position)) => {
                        let at = *position as usize;
                        let mut items = items.borrow_mut();
                        if at >= items.len() {
                            return Err(format!("index {at} is outside a list of {}", items.len()));
                        }
                        items[at] = value.clone();
                        Ok(value)
                    }
                    (Value::Map(entries), _) => {
                        entries.borrow_mut().set(index.to_string(), value.clone());
                        Ok(value)
                    }
                    _ => Err("cannot assign into that".to_string()),
                }
            }
            Expr::MemberAssign { object, name, value } => {
                let object = self.evaluate(object, scope.clone())?;
                let value = self.evaluate(value, scope)?;
                match object {
                    Value::Map(entries) => {
                        entries.borrow_mut().set(name.clone(), value.clone());
                        Ok(value)
                    }
                    other => Err(format!("cannot set .{name} on a {other}")),
                }
            }
            Expr::Assign { name, id, value } => {
                let value = self.evaluate(value, scope.clone())?;
                match self.slot_of(*id) {
                    Some(slot) if Env::write(&scope, slot.depth, slot.index, value.clone()) => Ok(value),
                    _ => Err(format!("cannot assign to undefined name {name}")),
                }
            }
        }
    }

    fn call(&mut self, target: Value, args: Vec<Value>) -> Result<Value, String> {
        match target {
            Value::Builtin(name) => self.builtin(name, args),
            Value::Function(function) => {
                if args.len() != function.params.len() {
                    return Err(format!("{} takes {} argument(s) and got {}", function.name, function.params.len(), args.len()));
                }
                let scope = Env::new(Some(function.closure.clone()));
                let outer = self.table.clone();
                self.table = function.table.clone();
                for (index, (_, param_id)) in function.params.iter().enumerate() {
                    let slot = self.slot_of(*param_id).map(|slot| slot.index).unwrap_or(index);
                    Env::define(&scope, slot, args[index].clone());
                }
                let answer = match self.run_in(&function.body, scope) {
                    Ok(Flow::Return(value)) => Ok(value),
                    Ok(_) => Ok(Value::Nil),
                    Err(error) if error == PROPAGATE => Ok(self.propagated.take().unwrap_or(Value::Nil)),
                    Err(error) => Err(error),
                };
                self.table = outer;
                answer
            }
            other => Err(format!("cannot call a {other}")),
        }
    }

    fn builtin(&mut self, name: &str, args: Vec<Value>) -> Result<Value, String> {
        match name {
            "len" => match &args[0] {
                Value::Text(text) => Ok(Value::Number(text.chars().count() as f64)),
                Value::List(items) => Ok(Value::Number(items.borrow().len() as f64)),
                Value::Map(entries) => Ok(Value::Number(entries.borrow().len() as f64)),
                other => Err(format!("len() cannot measure a {other}")),
            },
            "str" => Ok(Value::Text(args[0].to_string())),
            "num" => match &args[0] {
                Value::Number(number) => Ok(Value::Number(*number)),
                Value::Text(text) => text
                    .trim()
                    .parse::<f64>()
                    .map(Value::Number)
                    .map_err(|_| format!("num() cannot read {text:?}")),
                other => Err(format!("num() cannot convert a {other}")),
            },
            "push" => match &args[0] {
                Value::List(items) => {
                    items.borrow_mut().push(args[1].clone());
                    Ok(args[0].clone())
                }
                other => Err(format!("push() needs a list, got a {other}")),
            },
            "pop" => match &args[0] {
                Value::List(items) => Ok(items.borrow_mut().pop().unwrap_or(Value::Nil)),
                other => Err(format!("pop() needs a list, got a {other}")),
            },
            "keys" => match &args[0] {
                Value::Map(entries) => {
                    let names: Vec<Value> = entries.borrow().keys().into_iter().map(Value::Text).collect();
                    Ok(self.track_list(names))
                }
                other => Err(format!("keys() needs a map, got a {other}")),
            },
            "has" => match &args[0] {
                Value::Map(entries) => Ok(Value::Bool(entries.borrow().has(&args[1].to_string()))),
                other => Err(format!("has() needs a map, got a {other}")),
            },
            "split" => match (&args[0], &args[1]) {
                (Value::Text(text), Value::Text(separator)) if separator.is_empty() => {
                    let parts: Vec<Value> = text.chars().map(|character| Value::Text(character.to_string())).collect();
                    Ok(self.track_list(parts))
                }
                (Value::Text(text), Value::Text(separator)) => {
                    let parts: Vec<Value> = text.split(separator.as_str()).map(|part| Value::Text(part.to_string())).collect();
                    Ok(self.track_list(parts))
                }
                _ => Err("split() needs two pieces of text".to_string()),
            },
            "join" => match (&args[0], &args[1]) {
                (Value::List(items), Value::Text(separator)) => {
                    let parts: Vec<String> = items.borrow().iter().map(|item| item.to_string()).collect();
                    Ok(Value::Text(parts.join(separator)))
                }
                _ => Err("join() needs a list and a piece of text".to_string()),
            },
            "upper" => match &args[0] {
                Value::Text(text) => Ok(Value::Text(text.to_uppercase())),
                other => Err(format!("upper() needs text, got a {other}")),
            },
            "lower" => match &args[0] {
                Value::Text(text) => Ok(Value::Text(text.to_lowercase())),
                other => Err(format!("lower() needs text, got a {other}")),
            },
            "trim" => match &args[0] {
                Value::Text(text) => Ok(Value::Text(text.trim().to_string())),
                other => Err(format!("trim() needs text, got a {other}")),
            },
            "contains" => match (&args[0], &args[1]) {
                (Value::Text(text), Value::Text(part)) => Ok(Value::Bool(text.contains(part.as_str()))),
                (Value::List(items), value) => Ok(Value::Bool(
                    items.borrow().iter().any(|item| item.to_string() == value.to_string()),
                )),
                _ => Err("contains() needs text or a list".to_string()),
            },
            "slice" => match (&args[0], &args[1], &args[2]) {
                (Value::Text(text), Value::Number(from), Value::Number(to)) => {
                    let characters: Vec<char> = text.chars().collect();
                    let start = (*from as usize).min(characters.len());
                    let end = (*to as usize).min(characters.len());
                    Ok(Value::Text(characters[start..end.max(start)].iter().collect()))
                }
                (Value::List(items), Value::Number(from), Value::Number(to)) => {
                    let items = items.borrow();
                    let start = (*from as usize).min(items.len());
                    let end = (*to as usize).min(items.len());
                    let slice = items[start..end.max(start)].to_vec();
                    Ok(self.track_list(slice))
                }
                _ => Err("slice() needs text or a list and two numbers".to_string()),
            },
            "sort" => match &args[0] {
                Value::List(items) => {
                    let mut copy = items.borrow().clone();
                    copy.sort_by(|left, right| match (left, right) {
                        (Value::Number(a), Value::Number(b)) => a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal),
                        (Value::Text(a), Value::Text(b)) => a.cmp(b),
                        _ => std::cmp::Ordering::Equal,
                    });
                    Ok(self.track_list(copy))
                }
                other => Err(format!("sort() needs a list, got a {other}")),
            },
            "reverse" => match &args[0] {
                Value::List(items) => {
                    let mut copy = items.borrow().clone();
                    copy.reverse();
                    Ok(self.track_list(copy))
                }
                Value::Text(text) => Ok(Value::Text(text.chars().rev().collect())),
                other => Err(format!("reverse() needs a list or text, got a {other}")),
            },
            "sum" => match &args[0] {
                Value::List(items) => {
                    let mut total = 0.0;
                    for item in items.borrow().iter() {
                        match item {
                            Value::Number(number) => total += number,
                            other => return Err(format!("sum() needs numbers, found a {other}")),
                        }
                    }
                    Ok(Value::Number(total))
                }
                other => Err(format!("sum() needs a list, got a {other}")),
            },
            "min" => compare_pair(&args, true),
            "max" => compare_pair(&args, false),
            "replace" => match (&args[0], &args[1], &args[2]) {
                (Value::Text(text), Value::Text(from), Value::Text(to)) => Ok(Value::Text(text.replace(from.as_str(), to))),
                _ => Err("replace() needs three pieces of text".to_string()),
            },
            "ok" => Ok(self.result_value(true, args[0].clone())),
            "err" => match &args[0] {
                Value::Text(message) => Ok(self.result_value(false, Value::Text(message.clone()))),
                other => Err(format!("err() needs a message string, got a {other}")),
            },
            "is_ok" => Ok(Value::Bool(match &args[0] {
                Value::Map(entries) => matches!(entries.borrow().get("ok"), Some(Value::Bool(true))),
                _ => return Err("is_ok() needs a result".to_string()),
            })),
            "is_err" => Ok(Value::Bool(match &args[0] {
                Value::Map(entries) => !matches!(entries.borrow().get("ok"), Some(Value::Bool(true))),
                _ => return Err("is_err() needs a result".to_string()),
            })),
            "unwrap" => match &args[0] {
                Value::Map(entries) => {
                    let entries = entries.borrow();
                    match entries.get("ok") {
                        Some(Value::Bool(true)) => Ok(entries.get("value").unwrap_or(Value::Nil)),
                        _ => Err(format!("unwrap() on an error: {}", entries.get("error").map(|value| value.to_string()).unwrap_or_default())),
                    }
                }
                _ => Err("unwrap() needs a result".to_string()),
            },
            "unwrap_or" => match &args[0] {
                Value::Map(entries) => {
                    let entries = entries.borrow();
                    match entries.get("ok") {
                        Some(Value::Bool(true)) => Ok(entries.get("value").unwrap_or(Value::Nil)),
                        _ => Ok(args[1].clone()),
                    }
                }
                _ => Err("unwrap_or() needs a result".to_string()),
            },
            "error_of" => match &args[0] {
                Value::Map(entries) => {
                    let entries = entries.borrow();
                    match entries.get("ok") {
                        Some(Value::Bool(true)) => Ok(Value::Nil),
                        _ => Ok(entries.get("error").unwrap_or(Value::Nil)),
                    }
                }
                _ => Err("error_of() needs a result".to_string()),
            },
            "parse_number" => match &args[0] {
                Value::Number(number) => Ok(self.result_value(true, Value::Number(*number))),
                Value::Text(text) => {
                    let clean = text.trim();
                    if clean.is_empty() {
                        return Ok(self.result_value(false, Value::Text("there is no number here".to_string())));
                    }
                    match clean.parse::<f64>() {
                        Ok(number) => Ok(self.result_value(true, Value::Number(number))),
                        Err(_) => Ok(self.result_value(false, Value::Text(format!("{text:?} is not a number")))),
                    }
                }
                other => Ok(self.result_value(false, Value::Text(format!("cannot read a {other} as a number")))),
            },
            "gc" => {
                let scope = self.globals.clone();
                self.collect(&scope);
                Ok(Value::Number(self.tracked.len() as f64))
            }
            "heap_stats" => {
                let mut map = MapValue::new();
                map.set("live".to_string(), Value::Number(self.tracked.len() as f64));
                map.set("collections".to_string(), Value::Number(self.collections as f64));
                map.set("allocated".to_string(), Value::Number(self.allocated as f64));
                Ok(self.track_map(map))
            }
            "clock" => {
                let now = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|elapsed| elapsed.as_secs_f64())
                    .unwrap_or(0.0);
                Ok(Value::Number(now))
            }
            "type" => Ok(Value::Text(match &args[0] {
                Value::Nil => "nil".to_string(),
                Value::Number(_) => "number".to_string(),
                Value::Text(_) => "string".to_string(),
                Value::Bool(_) => "boolean".to_string(),
                Value::List(_) => "list".to_string(),
                Value::Map(_) => "map".to_string(),
                Value::Function(_) | Value::Builtin(_) => "function".to_string(),
            })),
            "abs" => number_builtin(&args[0], f64::abs),
            "floor" => number_builtin(&args[0], f64::floor),
            "ceil" => number_builtin(&args[0], f64::ceil),
            "round" => number_builtin(&args[0], f64::round),
            "sqrt" => number_builtin(&args[0], f64::sqrt),
            other => Err(format!("moss-rs does not know {other} yet")),
        }
    }
}

impl Machine {
    fn result_value(&mut self, ok: bool, inner: Value) -> Value {
        let mut map = MapValue::new();
        map.set("ok".to_string(), Value::Bool(ok));
        map.set(if ok { "value" } else { "error" }.to_string(), inner);
        self.track_map(map)
    }
}

fn compare_pair(args: &[Value], smallest: bool) -> Result<Value, String> {
    let (left, right) = match (&args[0], &args[1]) {
        (Value::Number(a), Value::Number(b)) => (*a, *b),
        _ => return Err("this needs two numbers".to_string()),
    };
    Ok(Value::Number(if smallest { left.min(right) } else { left.max(right) }))
}

fn number_builtin(value: &Value, work: fn(f64) -> f64) -> Result<Value, String> {
    match value {
        Value::Number(number) => Ok(Value::Number(work(*number))),
        other => Err(format!("this needs a number, got a {other}")),
    }
}

fn is_builtin(name: &str) -> bool {
    matches!(
        name,
        "len" | "str" | "num" | "push" | "pop" | "keys" | "has" | "split" | "join" | "upper" | "lower"
            | "trim" | "contains" | "abs" | "floor" | "ceil" | "round" | "sqrt" | "slice" | "sort"
            | "reverse" | "sum" | "min" | "max" | "replace" | "clock" | "type" | "ok" | "err" | "is_ok"
            | "is_err" | "unwrap" | "unwrap_or" | "error_of" | "parse_number" | "gc" | "heap_stats"
    )
}

fn builtin_name(name: &str) -> &'static str {
    match name {
        "len" => "len",
        "str" => "str",
        "num" => "num",
        "push" => "push",
        "pop" => "pop",
        "keys" => "keys",
        "has" => "has",
        "split" => "split",
        "join" => "join",
        "upper" => "upper",
        "lower" => "lower",
        "trim" => "trim",
        "contains" => "contains",
        "abs" => "abs",
        "floor" => "floor",
        "ceil" => "ceil",
        "round" => "round",
        "sqrt" => "sqrt",
        "slice" => "slice",
        "sort" => "sort",
        "reverse" => "reverse",
        "sum" => "sum",
        "min" => "min",
        "max" => "max",
        "replace" => "replace",
        "clock" => "clock",
        "type" => "type",
        "ok" => "ok",
        "err" => "err",
        "is_ok" => "is_ok",
        "is_err" => "is_err",
        "unwrap" => "unwrap",
        "unwrap_or" => "unwrap_or",
        "error_of" => "error_of",
        "parse_number" => "parse_number",
        "gc" => "gc",
        "heap_stats" => "heap_stats",
        _ => "len",
    }
}

fn truthy(value: &Value) -> bool {
    match value {
        Value::Nil => false,
        Value::Bool(value) => *value,
        _ => true,
    }
}

fn index_get(object: Value, index: Value) -> Result<Value, String> {
    match (&object, &index) {
        (Value::List(items), Value::Number(position)) => {
            let items = items.borrow();
            let at = *position as usize;
            if at >= items.len() {
                return Err(format!("index {at} is outside a list of {}", items.len()));
            }
            Ok(items[at].clone())
        }
        (Value::Text(text), Value::Number(position)) => {
            let characters: Vec<char> = text.chars().collect();
            let at = *position as usize;
            if at >= characters.len() {
                return Err(format!("index {at} is outside a string of {}", characters.len()));
            }
            Ok(Value::Text(characters[at].to_string()))
        }
        (Value::Map(entries), _) => Ok(entries.borrow().get(&index.to_string()).unwrap_or(Value::Nil)),
        _ => Err("cannot index that".to_string()),
    }
}

fn binary(op: &str, left: Value, right: Value) -> Result<Value, String> {
    match op {
        "==" => Ok(Value::Bool(equal(&left, &right))),
        "!=" => Ok(Value::Bool(!equal(&left, &right))),
        "+" => match (&left, &right) {
            (Value::Number(a), Value::Number(b)) => Ok(Value::Number(a + b)),
            (Value::Text(a), Value::Text(b)) => Ok(Value::Text(format!("{a}{b}"))),
            (Value::Text(a), other) => Ok(Value::Text(format!("{a}{other}"))),
            (other, Value::Text(b)) => Ok(Value::Text(format!("{other}{b}"))),
            (Value::List(a), Value::List(b)) => {
                let mut items = a.borrow().clone();
                items.extend(b.borrow().iter().cloned());
                Ok(Value::List(Rc::new(RefCell::new(items))))
            }
            _ => Err(format!("cannot add a {left} and a {right}")),
        },
        "-" | "*" | "/" | "%" => match (&left, &right) {
            (Value::Number(a), Value::Number(b)) => Ok(Value::Number(match op {
                "-" => a - b,
                "*" => a * b,
                "/" => a / b,
                _ => a % b,
            })),
            _ => Err(format!("{op} needs numbers and is given {left} and {right}")),
        },
        "<" | "<=" | ">" | ">=" => match (&left, &right) {
            (Value::Number(a), Value::Number(b)) => Ok(Value::Bool(match op {
                "<" => a < b,
                "<=" => a <= b,
                ">" => a > b,
                _ => a >= b,
            })),
            (Value::Text(a), Value::Text(b)) => Ok(Value::Bool(match op {
                "<" => a < b,
                "<=" => a <= b,
                ">" => a > b,
                _ => a >= b,
            })),
            _ => Err(format!("cannot compare {left} and {right}")),
        },
        _ => Err(format!("unknown operator {op}")),
    }
}

fn equal(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::Number(a), Value::Number(b)) => a == b,
        (Value::Text(a), Value::Text(b)) => a == b,
        (Value::Bool(a), Value::Bool(b)) => a == b,
        (Value::Nil, Value::Nil) => true,
        (Value::List(a), Value::List(b)) => Rc::ptr_eq(a, b),
        (Value::Map(a), Value::Map(b)) => Rc::ptr_eq(a, b),
        (Value::Function(a), Value::Function(b)) => Rc::ptr_eq(a, b),
        _ => false,
    }
}
