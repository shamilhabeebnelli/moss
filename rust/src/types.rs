use std::fmt;

#[derive(Debug, Clone, PartialEq)]
pub enum Type {
    Any,
    Number,
    Text,
    Boolean,
    Nil,
    List(Box<Type>),
    Map(Box<Type>),
    Result(Box<Type>),
    Function(Vec<Type>, Box<Type>),
}

impl fmt::Display for Type {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Type::Any => write!(formatter, "any value"),
            Type::Number => write!(formatter, "number"),
            Type::Text => write!(formatter, "string"),
            Type::Boolean => write!(formatter, "boolean"),
            Type::Nil => write!(formatter, "nil"),
            Type::List(inner) => write!(formatter, "list<{inner}>"),
            Type::Map(inner) => write!(formatter, "map<{inner}>"),
            Type::Result(inner) => write!(formatter, "result<{inner}>"),
            Type::Function(params, returns) => {
                let rendered: Vec<String> = params.iter().map(|param| param.to_string()).collect();
                write!(formatter, "fn({}) -> {returns}", rendered.join(", "))
            }
        }
    }
}

impl Type {
    pub fn accepts(&self, given: &Type) -> bool {
        if matches!(self, Type::Any) || matches!(given, Type::Any) {
            return true;
        }
        if self == given {
            return true;
        }
        match (self, given) {
            (Type::List(wanted), Type::List(has)) => wanted.accepts(has),
            (Type::Map(wanted), Type::Map(has)) => wanted.accepts(has),
            (Type::Result(wanted), Type::Result(has)) => wanted.accepts(has),
            (Type::Function(wanted_params, wanted_return), Type::Function(has_params, has_return)) => {
                wanted_params.len() == has_params.len()
                    && wanted_params.iter().zip(has_params.iter()).all(|(wanted, has)| wanted.accepts(has))
                    && wanted_return.accepts(has_return)
            }
            _ => false,
        }
    }

    pub fn join(&self, other: &Type) -> Type {
        if self == other {
            return self.clone();
        }
        if matches!(self, Type::Any) || matches!(other, Type::Any) {
            return Type::Any;
        }
        if matches!(self, Type::Nil) {
            return other.clone();
        }
        if matches!(other, Type::Nil) {
            return self.clone();
        }
        match (self, other) {
            (Type::List(left), Type::List(right)) => Type::List(Box::new(left.join(right))),
            (Type::Map(left), Type::Map(right)) => Type::Map(Box::new(left.join(right))),
            (Type::Result(left), Type::Result(right)) => Type::Result(Box::new(left.join(right))),
            _ => Type::Any,
        }
    }

    pub fn inner(&self) -> Type {
        match self {
            Type::List(inner) | Type::Map(inner) | Type::Result(inner) => (**inner).clone(),
            _ => Type::Any,
        }
    }

    pub fn is_result(&self) -> bool {
        matches!(self, Type::Result(_))
    }
}
