use crate::ast::{Expr, Located, Stmt};
use crate::lexer::{Token, TokenAt};
use crate::types::Type;

pub struct Parser {
    tokens: Vec<TokenAt>,
    at: usize,
    pub line: usize,
    next_id: usize,
}

type PResult<T> = Result<T, String>;

impl Parser {
    pub fn new(tokens: Vec<TokenAt>) -> Self {
        Parser { tokens, at: 0, line: 1, next_id: 0 }
    }

    fn peek(&self) -> &Token {
        &self.tokens[self.at].token
    }

    fn line(&self) -> usize {
        self.tokens[self.at].line
    }

    fn advance(&mut self) -> Token {
        let token = self.tokens[self.at].token.clone();
        if self.at + 1 < self.tokens.len() {
            self.at += 1;
        }
        token
    }

    fn check_operator(&self, text: &str) -> bool {
        matches!(self.peek(), Token::Operator(op) if op == text)
    }

    fn check_keyword(&self, text: &str) -> bool {
        matches!(self.peek(), Token::Keyword(word) if word == text)
    }

    fn expect_operator(&mut self, text: &str) -> PResult<()> {
        if self.check_operator(text) {
            self.advance();
            return Ok(());
        }
        Err(format!("expected {text} at line {}", self.line()))
    }

    fn parse_type(&mut self) -> PResult<Type> {
        if self.check_keyword("fn") {
            self.advance();
            self.expect_operator("(")?;
            let mut params = Vec::new();
            while !self.check_operator(")") {
                params.push(self.parse_type()?);
                if self.check_operator(",") {
                    self.advance();
                }
            }
            self.expect_operator(")")?;
            self.expect_operator("->")?;
            let returns = self.parse_type()?;
            return Ok(Type::Function(params, Box::new(returns)));
        }
        let name = self.take_name()?;
        let base = match name.as_str() {
            "any" => Type::Any,
            "number" => Type::Number,
            "string" => Type::Text,
            "boolean" => Type::Boolean,
            "nil" => Type::Nil,
            "list" => Type::List(Box::new(Type::Any)),
            "map" => Type::Map(Box::new(Type::Any)),
            "result" => Type::Result(Box::new(Type::Any)),
            other => return Err(format!("{other} is not a type at line {}", self.line())),
        };
        if self.check_operator("<") {
            self.advance();
            let inner = self.parse_type()?;
            self.expect_operator(">")?;
            return Ok(match base {
                Type::List(_) => Type::List(Box::new(inner)),
                Type::Map(_) => Type::Map(Box::new(inner)),
                Type::Result(_) => Type::Result(Box::new(inner)),
                other => other,
            });
        }
        Ok(base)
    }

    fn fresh_id(&mut self) -> usize {
        let id = self.next_id;
        self.next_id += 1;
        id
    }

    pub fn ids_used(&self) -> usize {
        self.next_id
    }

    fn take_name(&mut self) -> PResult<String> {
        match self.peek().clone() {
            Token::Name(name) => {
                self.advance();
                Ok(name)
            }
            other => Err(format!("expected a name and found {other:?} at line {}", self.line())),
        }
    }

    pub fn program(&mut self) -> PResult<Vec<Located>> {
        let mut statements = Vec::new();
        while !matches!(self.peek(), Token::End) {
            let line = self.line();
            let kind = self.statement()?;
            statements.push(Located { line, kind });
        }
        Ok(statements)
    }

    fn block(&mut self) -> PResult<Vec<Located>> {
        self.expect_operator("{")?;
        let mut statements = Vec::new();
        while !self.check_operator("}") {
            if matches!(self.peek(), Token::End) {
                return Err(format!("a block was never closed at line {}", self.line()));
            }
            let line = self.line();
            let kind = self.statement()?;
            statements.push(Located { line, kind });
        }
        self.expect_operator("}")?;
        Ok(statements)
    }

    fn statement(&mut self) -> PResult<Stmt> {
        if self.check_keyword("let") {
            self.advance();
            let name = self.take_name()?;
            let id = self.fresh_id();
            let mut hint = None;
            if self.check_operator(":") {
                self.advance();
                hint = Some(self.parse_type()?);
            }
            let mut value = None;
            if self.check_operator("=") {
                self.advance();
                value = Some(self.expression()?);
            }
            self.expect_operator(";")?;
            return Ok(Stmt::Let { name, id, hint, value });
        }
        let mut exported = false;
        if self.check_keyword("export") {
            self.advance();
            exported = true;
        }
        if self.check_keyword("fn") {
            self.advance();
            let name = self.take_name()?;
            let id = self.fresh_id();
            self.expect_operator("(")?;
            let mut params = Vec::new();
            while !self.check_operator(")") {
                let param = self.take_name()?;
                let param_id = self.fresh_id();
                let mut hint = None;
                if self.check_operator(":") {
                    self.advance();
                    hint = Some(self.parse_type()?);
                }
                params.push((param, hint, param_id));
                if self.check_operator(",") {
                    self.advance();
                }
            }
            self.expect_operator(")")?;
            let mut returns = None;
            if self.check_operator("->") {
                self.advance();
                returns = Some(self.parse_type()?);
            }
            let body = self.block()?;
            if exported {
                return Ok(Stmt::ExportFunction { name, id, params, returns, body });
            }
            return Ok(Stmt::Function { name, id, params, returns, body });
        }
        if exported {
            return Err(format!("export must come before fn at line {}", self.line()));
        }
        if self.check_keyword("module") {
            self.advance();
            let name = self.take_name()?;
            self.expect_operator(";")?;
            return Ok(Stmt::Module { name });
        }
        if self.check_keyword("import") {
            self.advance();
            let path = match self.advance() {
                Token::Text(text) => text,
                other => return Err(format!("import needs a path, found {other:?}")),
            };
            if !self.check_keyword("as") {
                return Err(format!("import needs 'as' at line {}", self.line()));
            }
            self.advance();
            let alias = self.take_name()?;
            let id = self.fresh_id();
            self.expect_operator(";")?;
            return Ok(Stmt::Import { path, alias, id });
        }
        if self.check_keyword("use") {
            self.advance();
            let path = match self.advance() {
                Token::Text(text) => text,
                other => return Err(format!("use needs a path, found {other:?}")),
            };
            self.expect_operator(";")?;
            return Ok(Stmt::Use { path });
        }
        if self.check_keyword("print") {
            self.advance();
            let value = self.expression()?;
            self.expect_operator(";")?;
            return Ok(Stmt::Print(value));
        }
        if self.check_keyword("if") {
            self.advance();
            let condition = self.expression()?;
            let then_body = self.block()?;
            let mut else_body = Vec::new();
            if self.check_keyword("else") {
                self.advance();
                if self.check_keyword("if") {
                    let line = self.line();
                    let kind = self.statement()?;
                    else_body.push(Located { line, kind });
                } else {
                    else_body = self.block()?;
                }
            }
            return Ok(Stmt::If { condition, then_body, else_body });
        }
        if self.check_keyword("while") {
            self.advance();
            let condition = self.expression()?;
            let body = self.block()?;
            return Ok(Stmt::While { condition, body });
        }
        if self.check_keyword("for") {
            self.advance();
            let wrapped = self.check_operator("(");
            if wrapped {
                self.advance();
            }
            let name = self.take_name()?;
            let id = self.fresh_id();
            if !self.check_keyword("in") {
                return Err(format!("a for loop needs 'in' at line {}", self.line()));
            }
            self.advance();
            let iterable = self.expression()?;
            if wrapped {
                self.expect_operator(")")?;
            }
            let body = self.block()?;
            return Ok(Stmt::For { name, id, iterable, body });
        }
        if self.check_keyword("return") {
            self.advance();
            let mut value = None;
            if !self.check_operator(";") {
                value = Some(self.expression()?);
            }
            self.expect_operator(";")?;
            return Ok(Stmt::Return(value));
        }
        if self.check_keyword("break") {
            self.advance();
            self.expect_operator(";")?;
            return Ok(Stmt::Break);
        }
        if self.check_keyword("continue") {
            self.advance();
            self.expect_operator(";")?;
            return Ok(Stmt::Continue);
        }
        if self.check_operator("{") {
            return Ok(Stmt::Block(self.block()?));
        }
        let value = self.expression()?;
        if self.check_operator(";") {
            self.advance();
        }
        Ok(Stmt::Expression(value))
    }

    pub fn expression(&mut self) -> PResult<Expr> {
        self.assignment()
    }

    fn assignment(&mut self) -> PResult<Expr> {
        let left = self.range()?;
        if self.check_operator("=") {
            self.advance();
            let value = self.assignment()?;
            return match left {
                Expr::Name { name, id } => Ok(Expr::Assign { name, id, value: Box::new(value) }),
                Expr::Index { object, index } => Ok(Expr::IndexAssign { object, index, value: Box::new(value) }),
                Expr::Member { object, name } => Ok(Expr::MemberAssign { object, name, value: Box::new(value) }),
                _ => Err(format!("cannot assign to that at line {}", self.line())),
            };
        }
        Ok(left)
    }

    fn binary_level(&mut self, next: fn(&mut Self) -> PResult<Expr>, operators: &[&str]) -> PResult<Expr> {
        let mut left = next(self)?;
        loop {
            let mut matched = None;
            for operator in operators {
                if self.check_operator(operator) {
                    matched = Some((*operator).to_string());
                    break;
                }
            }
            let Some(op) = matched else { return Ok(left) };
            self.advance();
            let right = next(self)?;
            left = Expr::Binary { op, left: Box::new(left), right: Box::new(right) };
        }
    }

    fn range(&mut self) -> PResult<Expr> {
        let start = self.or()?;
        if self.check_operator("..") {
            self.advance();
            let end = self.or()?;
            return Ok(Expr::Range { from: Box::new(start), to: Box::new(end) });
        }
        Ok(start)
    }

    fn or(&mut self) -> PResult<Expr> {
        let mut left = self.and()?;
        while self.check_operator("||") || self.check_keyword("or") {
            self.advance();
            let right = self.and()?;
            left = Expr::Binary { op: "||".into(), left: Box::new(left), right: Box::new(right) };
        }
        Ok(left)
    }

    fn and(&mut self) -> PResult<Expr> {
        let mut left = self.equality()?;
        while self.check_operator("&&") || self.check_keyword("and") {
            self.advance();
            let right = self.equality()?;
            left = Expr::Binary { op: "&&".into(), left: Box::new(left), right: Box::new(right) };
        }
        Ok(left)
    }

    fn equality(&mut self) -> PResult<Expr> {
        self.binary_level(Self::comparison, &["==", "!="])
    }

    fn comparison(&mut self) -> PResult<Expr> {
        self.binary_level(Self::term, &["<", "<=", ">", ">="])
    }

    fn term(&mut self) -> PResult<Expr> {
        self.binary_level(Self::factor, &["+", "-"])
    }

    fn factor(&mut self) -> PResult<Expr> {
        self.binary_level(Self::unary, &["*", "/", "%"])
    }

    fn unary(&mut self) -> PResult<Expr> {
        if self.check_keyword("not") {
            self.advance();
            let value = self.unary()?;
            return Ok(Expr::Unary { op: "!".into(), value: Box::new(value) });
        }
        if self.check_operator("!") || self.check_operator("-") {
            let op = match self.advance() {
                Token::Operator(text) => text,
                _ => unreachable!(),
            };
            let value = self.unary()?;
            return Ok(Expr::Unary { op, value: Box::new(value) });
        }
        self.call()
    }

    fn call(&mut self) -> PResult<Expr> {
        let mut expression = self.primary()?;
        loop {
            if self.check_operator("(") {
                self.advance();
                let mut args = Vec::new();
                while !self.check_operator(")") {
                    args.push(self.expression()?);
                    if self.check_operator(",") {
                        self.advance();
                    }
                }
                self.expect_operator(")")?;
                expression = Expr::Call { callee: Box::new(expression), args };
                continue;
            }
            if self.check_operator("[") {
                self.advance();
                let index = self.expression()?;
                self.expect_operator("]")?;
                expression = Expr::Index { object: Box::new(expression), index: Box::new(index) };
                continue;
            }
            if self.check_operator(".") {
                self.advance();
                let name = self.take_name()?;
                expression = Expr::Member { object: Box::new(expression), name };
                continue;
            }
            if self.check_operator("?") {
                self.advance();
                expression = Expr::Try(Box::new(expression));
                continue;
            }
            return Ok(expression);
        }
    }

    fn primary(&mut self) -> PResult<Expr> {
        match self.peek().clone() {
            Token::Number(value) => {
                self.advance();
                Ok(Expr::Number(value))
            }
            Token::Text(text) => {
                self.advance();
                Ok(Expr::Text(text))
            }
            Token::Keyword(word) if word == "true" => {
                self.advance();
                Ok(Expr::Bool(true))
            }
            Token::Keyword(word) if word == "false" => {
                self.advance();
                Ok(Expr::Bool(false))
            }
            Token::Keyword(word) if word == "nil" => {
                self.advance();
                Ok(Expr::Nil)
            }
            Token::Name(name) => {
                self.advance();
                let id = self.fresh_id();
                Ok(Expr::Name { name, id })
            }
            Token::Keyword(word) if word == "fn" => {
                self.advance();
                self.expect_operator("(")?;
                let mut params = Vec::new();
                while !self.check_operator(")") {
                    let param = self.take_name()?;
                    let param_id = self.fresh_id();
                    let mut hint = None;
                    if self.check_operator(":") {
                        self.advance();
                        hint = Some(self.parse_type()?);
                    }
                    params.push((param, hint, param_id));
                    if self.check_operator(",") {
                        self.advance();
                    }
                }
                self.expect_operator(")")?;
                let mut returns = None;
                if self.check_operator("->") {
                    self.advance();
                    returns = Some(self.parse_type()?);
                }
                let body = self.block()?;
                Ok(Expr::Lambda { params, returns, body })
            }
            Token::Operator(op) if op == "(" => {
                self.advance();
                let value = self.expression()?;
                self.expect_operator(")")?;
                Ok(value)
            }
            Token::Operator(op) if op == "[" => {
                self.advance();
                let mut items = Vec::new();
                while !self.check_operator("]") {
                    items.push(self.expression()?);
                    if self.check_operator(",") {
                        self.advance();
                    }
                }
                self.expect_operator("]")?;
                Ok(Expr::List(items))
            }
            Token::Operator(op) if op == "{" => {
                self.advance();
                let mut entries = Vec::new();
                while !self.check_operator("}") {
                    let key = match self.advance() {
                        Token::Name(name) => name,
                        Token::Text(text) => text,
                        other => return Err(format!("a map key must be a name or text, found {other:?}")),
                    };
                    self.expect_operator(":")?;
                    entries.push((key, self.expression()?));
                    if self.check_operator(",") {
                        self.advance();
                    }
                }
                self.expect_operator("}")?;
                Ok(Expr::Map(entries))
            }
            other => Err(format!("unexpected {other:?} at line {}", self.line())),
        }
    }
}
