use crate::ast::{Expr, Located, Stmt};
use crate::types::Type;
use std::collections::HashMap;

pub struct Checker {
    scopes: Vec<HashMap<String, Type>>,
    returns: Vec<Option<Type>>,
    line: usize,
}

type CResult<T> = Result<T, String>;

impl Checker {
    pub fn new() -> Self {
        let mut globals = HashMap::new();
        for (name, kind) in builtin_types() {
            globals.insert(name.to_string(), kind);
        }
        Checker { scopes: vec![globals], returns: Vec::new(), line: 0 }
    }

    pub fn check(&mut self, program: &[Located]) -> CResult<()> {
        self.block(program, false)
    }

    fn declare(&mut self, name: &str, kind: Type) {
        if let Some(scope) = self.scopes.last_mut() {
            scope.insert(name.to_string(), kind);
        }
    }

    fn lookup(&self, name: &str) -> Option<Type> {
        for scope in self.scopes.iter().rev() {
            if let Some(kind) = scope.get(name) {
                return Some(kind.clone());
            }
        }
        None
    }

    fn push(&mut self) {
        self.scopes.push(HashMap::new());
    }

    fn pop(&mut self) {
        self.scopes.pop();
    }

    fn block(&mut self, statements: &[Located], scoped: bool) -> CResult<()> {
        if scoped {
            self.push();
        }
        for statement in statements {
            self.statement(statement)?;
        }
        if scoped {
            self.pop();
        }
        Ok(())
    }

    fn statement(&mut self, located: &Located) -> CResult<()> {
        self.line = located.line;
        let line = located.line;
        self.kind(&located.kind).map_err(|error| {
            if error.contains(" at line ") {
                error
            } else {
                format!("{error} at line {line}")
            }
        })
    }

    fn kind(&mut self, statement: &Stmt) -> CResult<()> {
        match statement {
            Stmt::Let { name, hint, value, .. } => {
                if let (Some(Type::List(inner)), Some(Expr::List(items))) = (hint, value) {
                    for (index, item) in items.iter().enumerate() {
                        let kind = self.expression(item)?;
                        if !inner.accepts(&kind) {
                            return Err(format!("item {} of let {name} wants {inner} and is given {kind}", index + 1));
                        }
                    }
                }
                let kind = match value {
                    Some(expression) => self.expression(expression)?,
                    None => Type::Nil,
                };
                if let Some(wanted) = hint {
                    self.expect(wanted, &kind, &format!("{name}"))?;
                    self.declare(name, wanted.clone());
                } else {
                    self.declare(name, kind);
                }
                Ok(())
            }
            Stmt::Function { name, params, returns, body, .. } | Stmt::ExportFunction { name, params, returns, body, .. } => {
                self.declare(name, function_type(params, returns));
                self.function(params, returns, body, name)
            }
            Stmt::Print(expression) | Stmt::Expression(expression) => {
                self.expression(expression)?;
                Ok(())
            }
            Stmt::If { condition, then_body, else_body } => {
                self.expression(condition)?;
                self.block(then_body, true)?;
                self.block(else_body, true)
            }
            Stmt::While { condition, body } => {
                self.expression(condition)?;
                self.block(body, true)
            }
            Stmt::For { name, iterable, body, .. } => {
                let kind = self.expression(iterable)?;
                let item = match kind {
                    Type::List(inner) => (*inner).clone(),
                    Type::Text => Type::Text,
                    _ => Type::Any,
                };
                self.push();
                self.declare(name, item);
                for statement in body {
                    self.statement(statement)?;
                }
                self.pop();
                Ok(())
            }
            Stmt::Return(value) => {
                let kind = match value {
                    Some(expression) => self.expression(expression)?,
                    None => Type::Nil,
                };
                let wanted = self.returns.last().cloned().flatten();
                if let Some(wanted) = wanted {
                    if !wanted.accepts(&kind) {
                        return Err(format!("this function returns {wanted} and gives back {kind}"));
                    }
                }
                Ok(())
            }
            Stmt::Break | Stmt::Continue => Ok(()),
            Stmt::Block(statements) => self.block(statements, true),
            Stmt::Module { .. } => Ok(()),
            Stmt::Import { alias, .. } => {
                self.declare(alias, Type::Map(Box::new(Type::Any)));
                Ok(())
            }
            Stmt::Use { .. } => Ok(()),
        }
    }

    fn function(&mut self, params: &[(String, Option<Type>, usize)], returns: &Option<Type>, body: &[Located], _name: &str) -> CResult<()> {
        self.push();
        for (param, hint, _) in params {
            self.declare(param, hint.clone().unwrap_or(Type::Any));
        }
        self.returns.push(returns.clone());
        let answer = self.block(body, false);
        self.returns.pop();
        self.pop();
        answer
    }

    fn expect(&self, wanted: &Type, given: &Type, what: &str) -> CResult<()> {
        if wanted.accepts(given) {
            return Ok(());
        }
        Err(format!("{what} wants {wanted} and is given {given}"))
    }

    fn expression(&mut self, expression: &Expr) -> CResult<Type> {
        match expression {
            Expr::Number(_) => Ok(Type::Number),
            Expr::Text(_) => Ok(Type::Text),
            Expr::Bool(_) => Ok(Type::Boolean),
            Expr::Nil => Ok(Type::Nil),
            Expr::Name { name, .. } => match self.lookup(name) {
                Some(kind) => Ok(kind),
                None => Err(format!("undefined name {name}")),
            },
            Expr::List(items) => {
                let mut kind = Type::Any;
                for item in items {
                    kind = kind.join(&self.expression(item)?);
                }
                Ok(Type::List(Box::new(kind)))
            }
            Expr::Map(entries) => {
                let mut kind = Type::Any;
                for (_, item) in entries {
                    kind = kind.join(&self.expression(item)?);
                }
                Ok(Type::Map(Box::new(kind)))
            }
            Expr::Range { from, to } => {
                self.expression(from)?;
                self.expression(to)?;
                Ok(Type::List(Box::new(Type::Number)))
            }
            Expr::Lambda { params, returns, body } => {
                self.function(params, returns, body, "<lambda>")?;
                Ok(function_type(params, returns))
            }
            Expr::Try(inner) => {
                let kind = self.expression(inner)?;
                let returns = self.returns.last().cloned().flatten();
                match &returns {
                    Some(wanted) if wanted.is_result() => {}
                    Some(wanted) => return Err(format!("? needs a function that returns a result, and this one returns {wanted}")),
                    None => return Err("? can only be used inside a function".to_string()),
                }
                match kind {
                    Type::Result(inner) => Ok((*inner).clone()),
                    Type::Any => Ok(Type::Any),
                    other => Err(format!("? needs a result and is given {other}")),
                }
            }
            Expr::Unary { op, value } => {
                let kind = self.expression(value)?;
                if op == "-" {
                    if !matches!(kind, Type::Number | Type::Any) {
                        return Err(format!("cannot negate a {kind}"));
                    }
                    return Ok(Type::Number);
                }
                Ok(Type::Boolean)
            }
            Expr::Binary { op, left, right } => {
                let left = self.expression(left)?;
                let right = self.expression(right)?;
                self.binary(op, &left, &right)
            }
            Expr::Index { object, index } => {
                let object = self.expression(object)?;
                self.expression(index)?;
                match object {
                    Type::List(inner) | Type::Map(inner) | Type::Result(inner) => Ok((*inner).clone()),
                    Type::Text => Ok(Type::Text),
                    _ => Ok(Type::Any),
                }
            }
            Expr::Member { object, .. } => {
                let object = self.expression(object)?;
                match object {
                    Type::Map(inner) => Ok((*inner).clone()),
                    _ => Ok(Type::Any),
                }
            }
            Expr::IndexAssign { object, index, value } => {
                let object = self.expression(object)?;
                self.expression(index)?;
                let value = self.expression(value)?;
                if let Type::List(inner) = &object {
                    if !inner.accepts(&value) {
                        return Err(format!("a list item wants {inner} and is given {value}"));
                    }
                }
                Ok(value)
            }
            Expr::MemberAssign { object, value, .. } => {
                let object = self.expression(object)?;
                let value = self.expression(value)?;
                if let Type::Map(inner) = &object {
                    if !inner.accepts(&value) {
                        return Err(format!("a map value wants {inner} and is given {value}"));
                    }
                }
                Ok(value)
            }
            Expr::Assign { name, value, .. } => {
                let value = self.expression(value)?;
                let target = self.lookup(name).ok_or_else(|| format!("cannot assign to undefined name {name}"))?;
                self.expect(&target, &value, name)?;
                Ok(value)
            }
            Expr::Call { callee, args } => {
                let callee_type = self.expression(callee)?;
                let mut given = Vec::new();
                for argument in args {
                    given.push(self.expression(argument)?);
                }
                match callee_type {
                    Type::Function(params, returns) => {
                        if params.len() != given.len() {
                            let name = match &**callee {
                                Expr::Name { name, .. } => name.clone(),
                                _ => "this function".to_string(),
                            };
                            return Err(format!("{name} takes {} argument(s) and is given {}", params.len(), given.len()));
                        }
                        for (index, (wanted, has)) in params.iter().zip(given.iter()).enumerate() {
                            if !wanted.accepts(has) {
                                return Err(format!("argument {} wants {wanted} and is given {has}", index + 1));
                            }
                        }
                        Ok((*returns).clone())
                    }
                    Type::Any => Ok(Type::Any),
                    other => Err(format!("cannot call a {other}")),
                }
            }
        }
    }

    fn binary(&self, op: &str, left: &Type, right: &Type) -> CResult<Type> {
        match op {
            "==" | "!=" | "<" | "<=" | ">" | ">=" | "&&" | "||" => Ok(Type::Boolean),
            "+" => {
                if matches!(left, Type::Any) || matches!(right, Type::Any) {
                    return Ok(Type::Any);
                }
                if matches!(left, Type::Number) && matches!(right, Type::Number) {
                    return Ok(Type::Number);
                }
                if matches!(left, Type::Text) || matches!(right, Type::Text) {
                    return Ok(Type::Text);
                }
                if let (Type::List(a), Type::List(b)) = (left, right) {
                    return Ok(Type::List(Box::new(a.join(b))));
                }
                Err(format!("cannot add {left} and {right}"))
            }
            "-" | "*" | "/" | "%" => {
                for side in [left, right] {
                    if !matches!(side, Type::Number | Type::Any) {
                        return Err(format!("{op} needs numbers and is given {side}"));
                    }
                }
                Ok(Type::Number)
            }
            _ => Ok(Type::Any),
        }
    }
}

fn function_type(params: &[(String, Option<Type>, usize)], returns: &Option<Type>) -> Type {
    Type::Function(
        params.iter().map(|(_, hint, _)| hint.clone().unwrap_or(Type::Any)).collect(),
        Box::new(returns.clone().unwrap_or(Type::Any)),
    )
}

fn builtin_types() -> Vec<(&'static str, Type)> {
    let any = || Type::Any;
    let num = || Type::Number;
    let text = || Type::Text;
    let boolean = || Type::Boolean;
    let nil = || Type::Nil;
    let list_of = |inner: Type| Type::List(Box::new(inner));
    let map_of = |inner: Type| Type::Map(Box::new(inner));
    let result_of = |inner: Type| Type::Result(Box::new(inner));
    vec![
        ("len", Type::Function(vec![any()], Box::new(num()))),
        ("str", Type::Function(vec![any()], Box::new(text()))),
        ("num", Type::Function(vec![any()], Box::new(num()))),
        ("push", Type::Function(vec![list_of(any()), any()], Box::new(list_of(any())))),
        ("pop", Type::Function(vec![list_of(any())], Box::new(any()))),
        ("keys", Type::Function(vec![map_of(any())], Box::new(list_of(text())))),
        ("has", Type::Function(vec![map_of(any()), any()], Box::new(boolean()))),
        ("split", Type::Function(vec![text(), text()], Box::new(list_of(text())))),
        ("join", Type::Function(vec![list_of(any()), text()], Box::new(text()))),
        ("upper", Type::Function(vec![text()], Box::new(text()))),
        ("lower", Type::Function(vec![text()], Box::new(text()))),
        ("trim", Type::Function(vec![text()], Box::new(text()))),
        ("contains", Type::Function(vec![any(), any()], Box::new(boolean()))),
        ("replace", Type::Function(vec![text(), text(), text()], Box::new(text()))),
        ("slice", Type::Function(vec![any(), num(), num()], Box::new(any()))),
        ("sort", Type::Function(vec![list_of(any())], Box::new(list_of(any())))),
        ("reverse", Type::Function(vec![any()], Box::new(any()))),
        ("sum", Type::Function(vec![list_of(num())], Box::new(num()))),
        ("min", Type::Function(vec![num(), num()], Box::new(num()))),
        ("max", Type::Function(vec![num(), num()], Box::new(num()))),
        ("abs", Type::Function(vec![num()], Box::new(num()))),
        ("floor", Type::Function(vec![num()], Box::new(num()))),
        ("ceil", Type::Function(vec![num()], Box::new(num()))),
        ("round", Type::Function(vec![num()], Box::new(num()))),
        ("sqrt", Type::Function(vec![num()], Box::new(num()))),
        ("clock", Type::Function(vec![], Box::new(num()))),
        ("type", Type::Function(vec![any()], Box::new(text()))),
        ("ok", Type::Function(vec![any()], Box::new(result_of(any())))),
        ("err", Type::Function(vec![text()], Box::new(result_of(any())))),
        ("is_ok", Type::Function(vec![result_of(any())], Box::new(boolean()))),
        ("is_err", Type::Function(vec![result_of(any())], Box::new(boolean()))),
        ("unwrap", Type::Function(vec![result_of(any())], Box::new(any()))),
        ("unwrap_or", Type::Function(vec![result_of(any()), any()], Box::new(any()))),
        ("error_of", Type::Function(vec![result_of(any())], Box::new(any()))),
        ("parse_number", Type::Function(vec![any()], Box::new(result_of(num())))),
        ("sleep", Type::Function(vec![num()], Box::new(nil()))),
        ("gc", Type::Function(vec![], Box::new(num()))),
        ("heap_stats", Type::Function(vec![], Box::new(map_of(num())))),
    ]
}
