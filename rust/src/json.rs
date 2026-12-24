use std::fmt;

#[derive(Clone, Debug, PartialEq)]
pub enum Json {
    Null,
    Bool(bool),
    Number(f64),
    Text(String),
    Array(Vec<Json>),
    Object(Vec<(String, Json)>),
}

impl Json {
    pub fn get(&self, name: &str) -> Option<&Json> {
        match self {
            Json::Object(entries) => entries.iter().find(|(key, _)| key == name).map(|(_, value)| value),
            _ => None,
        }
    }

    pub fn as_text(&self) -> Option<&str> {
        match self {
            Json::Text(text) => Some(text),
            _ => None,
        }
    }

    pub fn as_number(&self) -> Option<f64> {
        match self {
            Json::Number(number) => Some(*number),
            _ => None,
        }
    }

    pub fn as_array(&self) -> Option<&Vec<Json>> {
        match self {
            Json::Array(items) => Some(items),
            _ => None,
        }
    }

    pub fn type_name(&self) -> &'static str {
        match self {
            Json::Null => "null",
            Json::Bool(_) => "boolean",
            Json::Number(_) => "number",
            Json::Text(_) => "string",
            Json::Array(_) => "array",
            Json::Object(_) => "object",
        }
    }
}

impl fmt::Display for Json {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Json::Null => write!(formatter, "null"),
            Json::Bool(value) => write!(formatter, "{value}"),
            Json::Number(number) => write!(formatter, "{number}"),
            Json::Text(text) => write!(formatter, "{}", quote(text)),
            Json::Array(items) => {
                write!(formatter, "[")?;
                for (at, item) in items.iter().enumerate() {
                    if at > 0 {
                        write!(formatter, ",")?;
                    }
                    write!(formatter, "{item}")?;
                }
                write!(formatter, "]")
            }
            Json::Object(entries) => {
                write!(formatter, "{{")?;
                for (at, (key, value)) in entries.iter().enumerate() {
                    if at > 0 {
                        write!(formatter, ",")?;
                    }
                    write!(formatter, "{}:{value}", quote(key))?;
                }
                write!(formatter, "}}")
            }
        }
    }
}

pub fn quote(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for character in text.chars() {
        match character {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            character if (character as u32) < 0x20 => {
                out.push_str(&format!("\\u{:04x}", character as u32));
            }
            character => out.push(character),
        }
    }
    out.push('"');
    out
}

pub fn parse(text: &str) -> Result<Json, String> {
    let mut reader = Reader { characters: text.chars().collect(), at: 0 };
    reader.space();
    let value = reader.value()?;
    reader.space();
    if reader.at < reader.characters.len() {
        return Err(format!("json: extra content at offset {}", reader.at));
    }
    Ok(value)
}

struct Reader {
    characters: Vec<char>,
    at: usize,
}

impl Reader {
    fn peek(&self) -> Option<char> {
        self.characters.get(self.at).copied()
    }

    fn take(&mut self) -> Option<char> {
        let character = self.peek();
        if character.is_some() {
            self.at += 1;
        }
        character
    }

    fn space(&mut self) {
        while let Some(character) = self.peek() {
            if character == ' ' || character == '\t' || character == '\n' || character == '\r' {
                self.at += 1;
            } else {
                break;
            }
        }
    }

    fn expect(&mut self, wanted: char) -> Result<(), String> {
        match self.take() {
            Some(character) if character == wanted => Ok(()),
            Some(character) => Err(format!("json: expected {wanted} and found {character} at offset {}", self.at - 1)),
            None => Err(format!("json: expected {wanted} and the text ended")),
        }
    }

    fn value(&mut self) -> Result<Json, String> {
        match self.peek() {
            Some('{') => self.object(),
            Some('[') => self.array(),
            Some('"') => Ok(Json::Text(self.string()?)),
            Some('t') => self.word("true", Json::Bool(true)),
            Some('f') => self.word("false", Json::Bool(false)),
            Some('n') => self.word("null", Json::Null),
            Some(character) if character == '-' || character.is_ascii_digit() => self.number(),
            Some(character) => Err(format!("json: unexpected {character} at offset {}", self.at)),
            None => Err("json: the text ended where a value should be".to_string()),
        }
    }

    fn word(&mut self, word: &str, value: Json) -> Result<Json, String> {
        for wanted in word.chars() {
            self.expect(wanted)?;
        }
        Ok(value)
    }

    fn object(&mut self) -> Result<Json, String> {
        self.expect('{')?;
        let mut entries = Vec::new();
        self.space();
        if self.peek() == Some('}') {
            self.take();
            return Ok(Json::Object(entries));
        }
        loop {
            self.space();
            let key = self.string()?;
            self.space();
            self.expect(':')?;
            self.space();
            let value = self.value()?;
            entries.push((key, value));
            self.space();
            match self.take() {
                Some(',') => continue,
                Some('}') => return Ok(Json::Object(entries)),
                Some(character) => return Err(format!("json: expected , or }} and found {character} at offset {}", self.at - 1)),
                None => return Err("json: the object ended early".to_string()),
            }
        }
    }

    fn array(&mut self) -> Result<Json, String> {
        self.expect('[')?;
        let mut items = Vec::new();
        self.space();
        if self.peek() == Some(']') {
            self.take();
            return Ok(Json::Array(items));
        }
        loop {
            self.space();
            items.push(self.value()?);
            self.space();
            match self.take() {
                Some(',') => continue,
                Some(']') => return Ok(Json::Array(items)),
                Some(character) => return Err(format!("json: expected , or ] and found {character} at offset {}", self.at - 1)),
                None => return Err("json: the array ended early".to_string()),
            }
        }
    }

    fn string(&mut self) -> Result<String, String> {
        self.expect('"')?;
        let mut text = String::new();
        loop {
            match self.take() {
                Some('"') => return Ok(text),
                Some('\\') => match self.take() {
                    Some('"') => text.push('"'),
                    Some('\\') => text.push('\\'),
                    Some('/') => text.push('/'),
                    Some('b') => text.push('\u{8}'),
                    Some('f') => text.push('\u{c}'),
                    Some('n') => text.push('\n'),
                    Some('r') => text.push('\r'),
                    Some('t') => text.push('\t'),
                    Some('u') => text.push(self.escape()?),
                    Some(character) => return Err(format!("json: unknown escape \\{character}")),
                    None => return Err("json: the text ended inside an escape".to_string()),
                },
                Some(character) => text.push(character),
                None => return Err("json: the text ended inside a string".to_string()),
            }
        }
    }

    fn escape(&mut self) -> Result<char, String> {
        let first = self.hex()?;
        if (0xd800..0xdc00).contains(&first) {
            self.expect('\\')?;
            self.expect('u')?;
            let second = self.hex()?;
            if !(0xdc00..0xe000).contains(&second) {
                return Err("json: a high surrogate is not followed by a low surrogate".to_string());
            }
            let code = 0x10000 + ((first - 0xd800) << 10) + (second - 0xdc00);
            return char::from_u32(code).ok_or_else(|| "json: that escape is not a character".to_string());
        }
        char::from_u32(first).ok_or_else(|| "json: that escape is not a character".to_string())
    }

    fn hex(&mut self) -> Result<u32, String> {
        let mut value = 0u32;
        for _ in 0..4 {
            let character = self.take().ok_or_else(|| "json: the text ended inside \\u".to_string())?;
            let digit = character.to_digit(16).ok_or_else(|| format!("json: {character} is not a hex digit"))?;
            value = value * 16 + digit;
        }
        Ok(value)
    }

    fn number(&mut self) -> Result<Json, String> {
        let start = self.at;
        if self.peek() == Some('-') {
            self.at += 1;
        }
        while let Some(character) = self.peek() {
            if character.is_ascii_digit() || character == '.' || character == 'e' || character == 'E' || character == '+' || character == '-' {
                self.at += 1;
            } else {
                break;
            }
        }
        let text: String = self.characters[start..self.at].iter().collect();
        text.parse::<f64>()
            .map(Json::Number)
            .map_err(|_| format!("json: {text} is not a number"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_nested_objects() {
        let value = parse("{\"a\":[1,2,{\"b\":\"c\"}],\"d\":null}").expect("valid json");
        assert_eq!(value.get("a").and_then(Json::as_array).map(|items| items.len()), Some(3));
        assert_eq!(value.get("d"), Some(&Json::Null));
    }

    #[test]
    fn reads_escapes_and_surrogate_pairs() {
        let value = parse("\"a\\n\\u00e9\\ud83d\\ude00\"").expect("valid json");
        assert_eq!(value.as_text(), Some("a\n\u{e9}\u{1f600}"));
    }

    #[test]
    fn refuses_broken_text() {
        assert!(parse("{\"a\":}").is_err());
        assert!(parse("[1,2").is_err());
        assert!(parse("{\"a\":1} extra").is_err());
    }

    #[test]
    fn writes_what_it_reads() {
        let text = "{\"name\":\"fib\",\"code\":[[\"CONST\",0],[\"HALT\",null]]}";
        assert_eq!(parse(text).expect("valid json").to_string(), text);
    }
}
