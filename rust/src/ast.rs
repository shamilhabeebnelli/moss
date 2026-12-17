use crate::types::Type;

#[derive(Debug, Clone)]
pub enum Expr {
    Number(f64),
    Text(String),
    Bool(bool),
    Nil,
    Name(String),
    List(Vec<Expr>),
    Map(Vec<(String, Expr)>),
    Binary { op: String, left: Box<Expr>, right: Box<Expr> },
    Unary { op: String, value: Box<Expr> },
    Call { callee: Box<Expr>, args: Vec<Expr> },
    Index { object: Box<Expr>, index: Box<Expr> },
    Member { object: Box<Expr>, name: String },
    IndexAssign { object: Box<Expr>, index: Box<Expr>, value: Box<Expr> },
    MemberAssign { object: Box<Expr>, name: String, value: Box<Expr> },
    Assign { name: String, value: Box<Expr> },
    Range { from: Box<Expr>, to: Box<Expr> },
    Try(Box<Expr>),
    Lambda { params: Vec<(String, Option<Type>)>, returns: Option<Type>, body: Vec<Stmt> },
}

#[derive(Debug, Clone)]
pub enum Stmt {
    Let { name: String, hint: Option<Type>, value: Option<Expr> },
    Function { name: String, params: Vec<(String, Option<Type>)>, returns: Option<Type>, body: Vec<Stmt> },
    Print(Expr),
    Expression(Expr),
    If { condition: Expr, then_body: Vec<Stmt>, else_body: Vec<Stmt> },
    While { condition: Expr, body: Vec<Stmt> },
    For { name: String, iterable: Expr, body: Vec<Stmt> },
    Return(Option<Expr>),
    Break,
    Continue,
    Block(Vec<Stmt>),
    Import { path: String, alias: String },
    Use { path: String },
    Module { name: String },
    ExportFunction { name: String, params: Vec<(String, Option<Type>)>, returns: Option<Type>, body: Vec<Stmt> },
}
