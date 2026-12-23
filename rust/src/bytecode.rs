use crate::json::{self, Json};
use std::rc::Rc;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Op {
    Const,
    Nil,
    True,
    False,
    Get,
    Set,
    Define,
    EnterScope,
    ExitScope,
    Pop,
    Dup,
    Add,
    Sub,
    Mul,
    Div,
    Mod,
    Neg,
    Not,
    Eq,
    Ne,
    Lt,
    Le,
    Gt,
    Ge,
    Jump,
    JumpIfFalse,
    JumpIfFalseKeep,
    JumpIfTrueKeep,
    Closure,
    Call,
    Return,
    Try,
    Print,
    BuildList,
    BuildMap,
    IndexGet,
    IndexSet,
    GetField,
    SetField,
    Len,
    Halt,
}

impl Op {
    pub fn from_name(name: &str) -> Option<Op> {
        let op = match name {
            "CONST" => Op::Const,
            "NIL" => Op::Nil,
            "TRUE" => Op::True,
            "FALSE" => Op::False,
            "GET" => Op::Get,
            "SET" => Op::Set,
            "DEFINE" => Op::Define,
            "ENTER_SCOPE" => Op::EnterScope,
            "EXIT_SCOPE" => Op::ExitScope,
            "POP" => Op::Pop,
            "DUP" => Op::Dup,
            "ADD" => Op::Add,
            "SUB" => Op::Sub,
            "MUL" => Op::Mul,
            "DIV" => Op::Div,
            "MOD" => Op::Mod,
            "NEG" => Op::Neg,
            "NOT" => Op::Not,
            "EQ" => Op::Eq,
            "NE" => Op::Ne,
            "LT" => Op::Lt,
            "LE" => Op::Le,
            "GT" => Op::Gt,
            "GE" => Op::Ge,
            "JUMP" => Op::Jump,
            "JUMP_IF_FALSE" => Op::JumpIfFalse,
            "JUMP_IF_FALSE_KEEP" => Op::JumpIfFalseKeep,
            "JUMP_IF_TRUE_KEEP" => Op::JumpIfTrueKeep,
            "CLOSURE" => Op::Closure,
            "CALL" => Op::Call,
            "RETURN" => Op::Return,
            "TRY" => Op::Try,
            "PRINT" => Op::Print,
            "BUILD_LIST" => Op::BuildList,
            "BUILD_MAP" => Op::BuildMap,
            "INDEX_GET" => Op::IndexGet,
            "INDEX_SET" => Op::IndexSet,
            "GET_FIELD" => Op::GetField,
            "SET_FIELD" => Op::SetField,
            "LEN" => Op::Len,
            "HALT" => Op::Halt,
            _ => return None,
        };
        Some(op)
    }

    pub fn name(self) -> &'static str {
        match self {
            Op::Const => "CONST",
            Op::Nil => "NIL",
            Op::True => "TRUE",
            Op::False => "FALSE",
            Op::Get => "GET",
            Op::Set => "SET",
            Op::Define => "DEFINE",
            Op::EnterScope => "ENTER_SCOPE",
            Op::ExitScope => "EXIT_SCOPE",
            Op::Pop => "POP",
            Op::Dup => "DUP",
            Op::Add => "ADD",
            Op::Sub => "SUB",
            Op::Mul => "MUL",
            Op::Div => "DIV",
            Op::Mod => "MOD",
            Op::Neg => "NEG",
            Op::Not => "NOT",
            Op::Eq => "EQ",
            Op::Ne => "NE",
            Op::Lt => "LT",
            Op::Le => "LE",
            Op::Gt => "GT",
            Op::Ge => "GE",
            Op::Jump => "JUMP",
            Op::JumpIfFalse => "JUMP_IF_FALSE",
            Op::JumpIfFalseKeep => "JUMP_IF_FALSE_KEEP",
            Op::JumpIfTrueKeep => "JUMP_IF_TRUE_KEEP",
            Op::Closure => "CLOSURE",
            Op::Call => "CALL",
            Op::Return => "RETURN",
            Op::Try => "TRY",
            Op::Print => "PRINT",
            Op::BuildList => "BUILD_LIST",
            Op::BuildMap => "BUILD_MAP",
            Op::IndexGet => "INDEX_GET",
            Op::IndexSet => "INDEX_SET",
            Op::GetField => "GET_FIELD",
            Op::SetField => "SET_FIELD",
            Op::Len => "LEN",
            Op::Halt => "HALT",
        }
    }
}

#[derive(Clone, Debug)]
pub struct Instr {
    pub op: Op,
    pub operand: usize,
}

#[derive(Clone)]
pub enum Constant {
    Nil,
    Bool(bool),
    Number(f64),
    Text(String),
    Function(Rc<Function>),
}

pub struct Function {
    pub name: String,
    pub arity: usize,
    pub params: Vec<String>,
    pub code: Vec<Instr>,
    pub lines: Vec<u32>,
}

pub struct Program {
    pub main: Rc<Function>,
    pub constants: Rc<Vec<Constant>>,
}

pub fn decode(text: &str) -> Result<Program, String> {
    let value = json::parse(text)?;
    let main = unit(&value, "<main>")?;
    let mut constants = Vec::new();
    for constant in value
        .get("constants")
        .ok_or_else(|| "bytecode: there are no constants".to_string())?
        .as_array()
        .ok_or_else(|| "bytecode: constants is not an array".to_string())?
    {
        constants.push(read_constant(constant)?);
    }
    Ok(Program { main, constants: Rc::new(constants) })
}

fn unit(value: &Json, fallback_name: &str) -> Result<Rc<Function>, String> {
    if !matches!(value, Json::Object(_)) {
        return Err(format!("bytecode: expected an object and found a {}", value.type_name()));
    }
    let name = value.get("name").and_then(Json::as_text).unwrap_or(fallback_name).to_string();
    let code_json = value.get("code").ok_or_else(|| "bytecode: there is no code".to_string())?;
    let lines_json = value.get("lines").ok_or_else(|| "bytecode: there is no lines".to_string())?;
    let mut code = Vec::new();
    for (at, instruction) in code_json
        .as_array()
        .ok_or_else(|| "bytecode: code is not an array".to_string())?
        .iter()
        .enumerate()
    {
        let parts = instruction
            .as_array()
            .ok_or_else(|| format!("bytecode: instruction {at} is not an array"))?;
        let name = parts
            .first()
            .and_then(Json::as_text)
            .ok_or_else(|| format!("bytecode: instruction {at} has no name"))?;
        let op = Op::from_name(name).ok_or_else(|| format!("bytecode: unknown instruction {name}"))?;
        let operand = match parts.get(1) {
            Some(Json::Number(number)) => {
                if *number < 0.0 || number.fract() != 0.0 {
                    return Err(format!("bytecode: instruction {at} has operand {number}"));
                }
                *number as usize
            }
            Some(Json::Null) | None => 0,
            Some(other) => return Err(format!("bytecode: instruction {at} has a {} operand", other.type_name())),
        };
        code.push(Instr { op, operand });
    }
    let mut lines = Vec::with_capacity(code.len());
    for line in lines_json
        .as_array()
        .ok_or_else(|| "bytecode: lines is not an array".to_string())?
    {
        lines.push(line.as_number().unwrap_or(0.0) as u32);
    }
    let params = match value.get("params") {
        Some(Json::Array(items)) => items
            .iter()
            .map(|item| item.as_text().map(|text| text.to_string()))
            .collect::<Option<Vec<String>>>()
            .ok_or_else(|| "bytecode: a parameter is not a string".to_string())?,
        Some(_) => return Err("bytecode: params is not an array".to_string()),
        None => Vec::new(),
    };
    let arity = value.get("arity").and_then(Json::as_number).map(|number| number as usize).unwrap_or(params.len());
    Ok(Rc::new(Function { name, arity, params, code, lines }))
}

fn read_constant(value: &Json) -> Result<Constant, String> {
    match value {
        Json::Null => Ok(Constant::Nil),
        Json::Bool(flag) => Ok(Constant::Bool(*flag)),
        Json::Number(number) => Ok(Constant::Number(*number)),
        Json::Text(text) => Ok(Constant::Text(text.clone())),
        Json::Object(_) => {
            if value.get("code").is_some() {
                Ok(Constant::Function(unit(value, "<lambda>")?))
            } else {
                Err("bytecode: a constant object is neither a function nor a value".to_string())
            }
        }
        Json::Array(_) => Err("bytecode: a constant array has no value in moss".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_program() {
        let program = decode("{\"code\":[[\"CONST\",0],[\"PRINT\",null],[\"HALT\",null]],\"constants\":[\"hi\"],\"lines\":[1,1,1]}")
            .expect("valid bytecode");
        assert_eq!(program.main.code.len(), 3);
        assert_eq!(program.main.code[0].op, Op::Const);
        assert_eq!(program.main.lines[1], 1);
        assert_eq!(program.constants.len(), 1);
    }

    #[test]
    fn reads_a_function_constant() {
        let text = "{\"code\":[[\"CLOSURE\",0],[\"HALT\",null]],\"constants\":[{\"name\":\"f\",\"arity\":1,\"params\":[\"n\"],\"code\":[[\"GET\",0],[\"RETURN\",null]],\"lines\":[2,2]}],\"lines\":[1,1]}";
        let program = decode(text).expect("valid bytecode");
        match &program.constants[0] {
            Constant::Function(function) => {
                assert_eq!(function.name, "f");
                assert_eq!(function.arity, 1);
                assert_eq!(function.params, vec!["n".to_string()]);
            }
            _ => panic!("the constant should be a function"),
        }
    }

    #[test]
    fn refuses_an_unknown_instruction() {
        assert!(decode("{\"code\":[[\"WAT\",null]],\"constants\":[],\"lines\":[1]}").is_err());
    }
}
