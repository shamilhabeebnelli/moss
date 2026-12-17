export const KEYWORDS = new Set([
  "let", "fn", "return", "if", "else", "while", "for", "in", "true", "false", "nil", "and", "or", "not",
  "break", "continue", "print", "use", "module", "export", "import", "as",
]);

const TWO_CHAR = new Set(["==", "!=", "<=", ">=", "&&", "||", "..", "->"]);

const isDigit = (char) => char >= "0" && char <= "9";
const isAlpha = (char) => /[A-Za-z_]/.test(char);

export class LexError extends Error {
  constructor(message, line, column) {
    super(`${message} at ${line}:${column}`);
    this.name = "LexError";
    this.line = line;
    this.column = column;
  }
}

export function tokenize(source) {
  const tokens = [];
  let index = 0;
  let line = 1;
  let column = 1;

  const advance = () => {
    const char = source[index];
    index += 1;
    if (char === "\n") {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
    return char;
  };

  const push = (type, value, startLine, startColumn) => {
    tokens.push({ type, value, line: startLine, column: startColumn });
  };

  while (index < source.length) {
    const char = source[index];

    if (char === "\n" || char === " " || char === "\t" || char === "\r") {
      advance();
      continue;
    }

    if (char === "/" && source[index + 1] === "/") {
      while (index < source.length && source[index] !== "\n") advance();
      continue;
    }

    if (char === "#" && source[index + 1] === "!") {
      while (index < source.length && source[index] !== "\n") advance();
      continue;
    }

    const startLine = line;
    const startColumn = column;

    if (isDigit(char) || (char === "." && isDigit(source[index + 1]))) {
      let text = "";
      while (index < source.length && isDigit(source[index])) text += advance();
      if (source[index] === "." && source[index + 1] !== "." && isDigit(source[index + 1])) {
        text += advance();
        while (index < source.length && isDigit(source[index])) text += advance();
      }
      push("number", Number(text), startLine, startColumn);
      continue;
    }

    if (isAlpha(char)) {
      let text = "";
      while (index < source.length && (isAlpha(source[index]) || isDigit(source[index]))) text += advance();
      push(KEYWORDS.has(text) ? "keyword" : "name", text, startLine, startColumn);
      continue;
    }

    if (char === '"' || char === "'") {
      const quote = advance();
      let text = "";
      let closed = false;
      while (index < source.length) {
        const next = advance();
        if (next === quote) {
          closed = true;
          break;
        }
        if (next === "\n") throw new LexError("unterminated string", startLine, startColumn);
        if (next === "\\") {
          const escape = advance();
          const table = { n: "\n", t: "\t", "\\": "\\", '"': '"', "'": "'", r: "\r", "0": "\0" };
          if (!(escape in table)) throw new LexError(`unknown escape \\${escape}`, line, column - 1);
          text += table[escape];
          continue;
        }
        text += next;
      }
      if (!closed) throw new LexError("unterminated string", startLine, startColumn);
      push("string", text, startLine, startColumn);
      continue;
    }

    const pair = char + (source[index + 1] || "");
    if (TWO_CHAR.has(pair)) {
      advance();
      advance();
      push("operator", pair, startLine, startColumn);
      continue;
    }

    if ("+-*/%(){}[],:;<>!=.?".includes(char)) {
      advance();
      push("operator", char, startLine, startColumn);
      continue;
    }

    throw new LexError(`unexpected character ${JSON.stringify(char)}`, startLine, startColumn);
  }

  push("eof", null, line, column);
  return tokens;
}
