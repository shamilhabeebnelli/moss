use crate::types::Type;

#[derive(Debug, Clone)]
pub struct Located {
    pub line: usize,
    pub kind: Stmt,
}

#[derive(Debug, Clone)]
pub enum Expr {
    Number(f64),
    Text(String),
    Bool(bool),
    Nil,
    Name { name: String, id: usize },
    List(Vec<Expr>),
    Map(Vec<(String, Expr)>),
    Binary { op: String, left: Box<Expr>, right: Box<Expr> },
    Unary { op: String, value: Box<Expr> },
    Call { callee: Box<Expr>, args: Vec<Expr> },
    Index { object: Box<Expr>, index: Box<Expr> },
    Member { object: Box<Expr>, name: String },
    IndexAssign { object: Box<Expr>, index: Box<Expr>, value: Box<Expr> },
    MemberAssign { object: Box<Expr>, name: String, value: Box<Expr> },
    Assign { name: String, id: usize, value: Box<Expr> },
    Range { from: Box<Expr>, to: Box<Expr> },
    Try(Box<Expr>),
    Lambda { params: Vec<(String, Option<Type>, usize)>, returns: Option<Type>, body: Vec<Located> },
}

#[derive(Debug, Clone)]
pub enum Stmt {
    Let { name: String, id: usize, hint: Option<Type>, value: Option<Expr> },
    Function { name: String, id: usize, params: Vec<(String, Option<Type>, usize)>, returns: Option<Type>, body: Vec<Located> },
    Print(Expr),
    Expression(Expr),
    If { condition: Expr, then_body: Vec<Located>, else_body: Vec<Located> },
    While { condition: Expr, body: Vec<Located> },
    For { name: String, id: usize, iterable: Expr, body: Vec<Located> },
    Return(Option<Expr>),
    Break,
    Continue,
    Block(Vec<Located>),
    Import { path: String, alias: String, id: usize },
    Use { path: String },
    Module { name: String },
    ExportFunction { name: String, id: usize, params: Vec<(String, Option<Type>, usize)>, returns: Option<Type>, body: Vec<Located> },
}
