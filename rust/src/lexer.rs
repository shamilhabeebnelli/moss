#[derive(Debug, Clone, PartialEq)]
pub enum Token {
    Number(f64),
    Text(String),
    Name(String),
    Keyword(String),
    Operator(String),
    End,
}

#[derive(Debug, Clone)]
pub struct TokenAt {
    pub token: Token,
    pub line: usize,
}

const KEYWORDS: [&str; 22] = [
    "let", "fn", "if", "else", "while", "for", "in", "return", "break", "continue", "true", "false", "print",
    "module", "import", "export", "use", "as", "nil", "not", "and", "or",
];

pub fn tokenize(source: &str) -> Result<Vec<TokenAt>, String> {
    let chars: Vec<char> = source.chars().collect();
    let mut tokens = Vec::new();
    let mut index = 0;
    let mut line = 1;
    while index < chars.len() {
        let character = chars[index];
        if character == '\n' {
            line += 1;
            index += 1;
            continue;
        }
        if character.is_whitespace() {
            index += 1;
            continue;
        }
        if character == '#' {
            while index < chars.len() && chars[index] != '\n' {
                index += 1;
            }
            continue;
        }
        if character == '/' && index + 1 < chars.len() && chars[index + 1] == '/' {
            while index < chars.len() && chars[index] != '\n' {
                index += 1;
            }
            continue;
        }
        if character.is_ascii_digit() {
            let start = index;
            while index < chars.len() && chars[index].is_ascii_digit() {
                index += 1;
            }
            if index + 1 < chars.len() && chars[index] == '.' && chars[index + 1].is_ascii_digit() {
                index += 1;
                while index < chars.len() && chars[index].is_ascii_digit() {
                    index += 1;
                }
            }
            let text: String = chars[start..index].iter().collect();
            let value = text.parse::<f64>().map_err(|_| format!("bad number {text} at line {line}"))?;
            tokens.push(TokenAt { token: Token::Number(value), line });
            continue;
        }
        if character == '"' {
            index += 1;
            let mut text = String::new();
            while index < chars.len() && chars[index] != '"' {
                if chars[index] == '\\' && index + 1 < chars.len() {
                    index += 1;
                    match chars[index] {
                        'n' => text.push('\n'),
                        't' => text.push('\t'),
                        other => text.push(other),
                    }
                    index += 1;
                    continue;
                }
                if chars[index] == '\n' {
                    line += 1;
                }
                text.push(chars[index]);
                index += 1;
            }
            if index >= chars.len() {
                return Err(format!("unterminated text at line {line}"));
            }
            index += 1;
            tokens.push(TokenAt { token: Token::Text(text), line });
            continue;
        }
        if character.is_alphabetic() || character == '_' {
            let start = index;
            while index < chars.len() && (chars[index].is_alphanumeric() || chars[index] == '_') {
                index += 1;
            }
            let word: String = chars[start..index].iter().collect();
            let token = if KEYWORDS.contains(&word.as_str()) {
                Token::Keyword(word)
            } else {
                Token::Name(word)
            };
            tokens.push(TokenAt { token, line });
            continue;
        }
        let two: String = chars[index..(index + 2).min(chars.len())].iter().collect();
        if ["==", "!=", "<=", ">=", "&&", "||", "..", "->"].contains(&two.as_str()) {
            tokens.push(TokenAt { token: Token::Operator(two), line });
            index += 2;
            continue;
        }
        if "+-*/%(){}[],:;<>!=.?".contains(character) {
            tokens.push(TokenAt { token: Token::Operator(character.to_string()), line });
            index += 1;
            continue;
        }
        return Err(format!("unexpected character {character} at line {line}"));
    }
    tokens.push(TokenAt { token: Token::End, line });
    Ok(tokens)
}
