use crate::ast::{Expr, Located, Stmt};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy)]
pub struct Slot {
    pub depth: usize,
    pub index: usize,
}

pub struct Resolver {
    scopes: Vec<HashMap<String, usize>>,
    slots: Vec<usize>,
    pub table: Vec<Option<Slot>>,
}

impl Resolver {
    pub fn new(ids: usize) -> Self {
        Resolver { scopes: vec![HashMap::new()], slots: vec![0], table: vec![None; ids] }
    }

    pub fn program(&mut self, program: &[Located]) {
        self.block(program, false);
    }

    fn push(&mut self) {
        self.scopes.push(HashMap::new());
        self.slots.push(0);
    }

    fn pop(&mut self) {
        self.scopes.pop();
        self.slots.pop();
    }

    fn bind(&mut self, name: &str, id: usize) {
        let index = *self.slots.last().unwrap_or(&0);
        if let Some(slots) = self.slots.last_mut() {
            *slots += 1;
        }
        if let Some(scope) = self.scopes.last_mut() {
            scope.insert(name.to_string(), index);
        }
        if id < self.table.len() {
            self.table[id] = Some(Slot { depth: 0, index });
        }
    }

    fn resolve(&mut self, name: &str, id: usize) {
        let mut depth = 0;
        for scope in self.scopes.iter().rev() {
            if let Some(index) = scope.get(name) {
                if id < self.table.len() {
                    self.table[id] = Some(Slot { depth, index: *index });
                }
                return;
            }
            depth += 1;
        }
    }

    fn block(&mut self, statements: &[Located], scoped: bool) {
        if scoped {
            self.push();
        }
        for statement in statements {
            self.statement(&statement.kind);
        }
        if scoped {
            self.pop();
        }
    }

    fn statement(&mut self, statement: &Stmt) {
        match statement {
            Stmt::Let { name, id, value, .. } => {
                if let Some(expression) = value {
                    self.expression(expression);
                }
                self.bind(name, *id);
            }
            Stmt::Function { name, id, params, body, .. } | Stmt::ExportFunction { name, id, params, body, .. } => {
                self.bind(name, *id);
                self.function(params, body);
            }
            Stmt::Print(expression) | Stmt::Expression(expression) => self.expression(expression),
            Stmt::If { condition, then_body, else_body } => {
                self.expression(condition);
                self.block(then_body, true);
                self.block(else_body, true);
            }
            Stmt::While { condition, body } => {
                self.expression(condition);
                self.block(body, true);
            }
            Stmt::For { name, id, iterable, body } => {
                self.expression(iterable);
                self.push();
                self.bind(name, *id);
                for statement in body {
                    self.statement(&statement.kind);
                }
                self.pop();
            }
            Stmt::Return(value) => {
                if let Some(expression) = value {
                    self.expression(expression);
                }
            }
            Stmt::Import { alias, id, .. } => self.bind(alias, *id),
            Stmt::Break | Stmt::Continue | Stmt::Module { .. } | Stmt::Use { .. } => {}
            Stmt::Block(statements) => self.block(statements, true),
        }
    }

    fn function(&mut self, params: &[(String, Option<crate::types::Type>, usize)], body: &[Located]) {
        self.push();
        for (name, _, id) in params {
            self.bind(name, *id);
        }
        for statement in body {
            self.statement(&statement.kind);
        }
        self.pop();
    }

    fn expression(&mut self, expression: &Expr) {
        match expression {
            Expr::Number(_) | Expr::Text(_) | Expr::Bool(_) | Expr::Nil => {}
            Expr::Name { name, id } => self.resolve(name, *id),
            Expr::List(items) => {
                for item in items {
                    self.expression(item);
                }
            }
            Expr::Map(entries) => {
                for (_, item) in entries {
                    self.expression(item);
                }
            }
            Expr::Range { from, to } => {
                self.expression(from);
                self.expression(to);
            }
            Expr::Try(inner) => self.expression(inner),
            Expr::Unary { value, .. } => self.expression(value),
            Expr::Binary { left, right, .. } => {
                self.expression(left);
                self.expression(right);
            }
            Expr::Call { callee, args } => {
                self.expression(callee);
                for argument in args {
                    self.expression(argument);
                }
            }
            Expr::Index { object, index } => {
                self.expression(object);
                self.expression(index);
            }
            Expr::Member { object, .. } => self.expression(object),
            Expr::IndexAssign { object, index, value } => {
                self.expression(object);
                self.expression(index);
                self.expression(value);
            }
            Expr::MemberAssign { object, value, .. } => {
                self.expression(object);
                self.expression(value);
            }
            Expr::Assign { name, id, value } => {
                self.expression(value);
                self.resolve(name, *id);
            }
            Expr::Lambda { params, body, .. } => self.function(params, body),
        }
    }
}
