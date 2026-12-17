import { tokenize } from "./lexer.js";

export class ParseError extends Error {
  constructor(message, token) {
    super(`${message} at ${token.line}:${token.column}`);
    this.name = "ParseError";
    this.line = token.line;
    this.column = token.column;
  }
}

const BINARY_PRECEDENCE = new Map([
  ["or", 1], ["||", 1],
  ["and", 2], ["&&", 2],
  ["==", 3], ["!=", 3],
  ["<", 4], ["<=", 4], [">", 4], [">=", 4],
  ["+", 5], ["-", 5],
  ["*", 6], ["/", 6], ["%", 6],
]);

class Parser {
  constructor(tokens) {
    this.tokens = tokens;
    this.index = 0;
  }

  peek(offset = 0) {
    return this.tokens[Math.min(this.index + offset, this.tokens.length - 1)];
  }

  at(type, value) {
    const token = this.peek();
    return token.type === type && (value === undefined || token.value === value);
  }

  check(type, value) {
    if (this.at(type, value)) {
      this.index += 1;
      return this.tokens[this.index - 1];
    }
    return null;
  }

  expect(type, value, message) {
    const token = this.check(type, value);
    if (!token) throw new ParseError(message || `expected ${value || type}`, this.peek());
    return token;
  }

  program() {
    const body = [];
    while (!this.at("eof")) body.push(this.statement());
    return { type: "Program", body };
  }

  statement() {
    if (this.check("keyword", "module")) {
      const token = this.tokens[this.index - 1];
      const name = this.expect("name", undefined, "expected a module name");
      this.expect("operator", ";");
      return { type: "Module", name: name.value, line: token.line };
    }
    if (this.check("keyword", "export")) {
      const token = this.tokens[this.index - 1];
      const declaration = this.statement();
      if (declaration.type !== "Let" && declaration.type !== "Function") {
        throw new ParseError("only let and fn can be exported", token);
      }
      return { type: "Export", declaration, line: token.line };
    }
    if (this.check("keyword", "import")) {
      const token = this.tokens[this.index - 1];
      const target = this.expect("string", undefined, "expected a module path in quotes");
      let alias = null;
      if (this.check("keyword", "as")) {
        alias = this.expect("name", undefined, "expected a name after as").value;
      }
      this.expect("operator", ";");
      return { type: "Import", path: target.value, alias, line: token.line };
    }
    if (this.check("keyword", "let")) return this.letStatement();
    if (this.check("keyword", "fn")) return this.fnStatement();
    if (this.check("keyword", "if")) return this.ifStatement();
    if (this.check("keyword", "while")) return this.whileStatement();
    if (this.check("keyword", "for")) return this.forStatement();
    if (this.check("keyword", "return")) return this.returnStatement();
    if (this.check("keyword", "break")) {
      const token = this.tokens[this.index - 1];
      this.expect("operator", ";");
      return { type: "Break", line: token.line };
    }
    if (this.check("keyword", "continue")) {
      const token = this.tokens[this.index - 1];
      this.expect("operator", ";");
      return { type: "Continue", line: token.line };
    }
    if (this.check("keyword", "use")) {
      const token = this.tokens[this.index - 1];
      const target = this.expect("string", undefined, "expected a file path in quotes after use");
      this.expect("operator", ";");
      return { type: "Use", path: target.value, line: token.line };
    }
    if (this.check("keyword", "print")) {
      const token = this.tokens[this.index - 1];
      const value = this.expression();
      this.expect("operator", ";");
      return { type: "Print", value, line: token.line };
    }
    if (this.at("operator", "{")) return this.block();
    return this.expressionStatement();
  }

  block() {
    const start = this.expect("operator", "{");
    const body = [];
    while (!this.at("operator", "}") && !this.at("eof")) body.push(this.statement());
    this.expect("operator", "}", "expected } to close the block");
    return { type: "Block", body, line: start.line };
  }

  letStatement() {
    const start = this.tokens[this.index - 1];
    const name = this.expect("name", undefined, "expected a name after let");
    let annotation = null;
    if (this.check("operator", ":")) annotation = this.typeExpression();
    let value = null;
    if (this.check("operator", "=")) value = this.expression();
    this.expect("operator", ";");
    return { type: "Let", name: name.value, annotation, value, line: start.line };
  }

  typeExpression() {
    const token = this.at("keyword", "fn") ? this.tokens[this.index++] : this.expect("name", undefined, "expected a type name");
    const name = token.value;
    const args = [];
    if (this.check("operator", "<")) {
      do {
        args.push(this.typeExpression());
      } while (this.check("operator", ","));
      this.expect("operator", ">", "expected > to close the type");
    }
    if (this.check("operator", "(")) {
      const params = [];
      if (!this.at("operator", ")")) {
        do {
          params.push(this.typeExpression());
        } while (this.check("operator", ","));
      }
      this.expect("operator", ")");
      this.expect("operator", "->", "expected -> and a return type");
      return { type: "Type", name: "fn", args: params, returns: this.typeExpression(), line: token.line };
    }
    return { type: "Type", name, args, line: token.line };
  }

  fnStatement() {
    const start = this.tokens[this.index - 1];
    const name = this.expect("name", undefined, "expected a function name");
    this.expect("operator", "(");
    const params = [];
    const annotations = [];
    if (!this.at("operator", ")")) {
      do {
        const param = this.expect("name", undefined, "expected a parameter name");
        params.push(param.value);
        if (this.check("operator", ":")) annotations.push(this.typeExpression());
        else annotations.push(null);
      } while (this.check("operator", ","));
    }
    this.expect("operator", ")", "expected ) after the parameters");
    let returns = null;
    if (this.check("operator", "->")) returns = this.typeExpression();
    const body = this.block();
    return { type: "Function", name: name.value, params, annotations, returns, body, line: start.line };
  }

  ifStatement() {
    const start = this.tokens[this.index - 1];
    this.expect("operator", "(");
    const test = this.expression();
    this.expect("operator", ")");
    const consequent = this.statement();
    let alternate = null;
    if (this.check("keyword", "else")) alternate = this.statement();
    return { type: "If", test, consequent, alternate, line: start.line };
  }

  whileStatement() {
    const start = this.tokens[this.index - 1];
    this.expect("operator", "(");
    const test = this.expression();
    this.expect("operator", ")");
    const body = this.statement();
    return { type: "While", test, body, line: start.line };
  }

  forStatement() {
    const start = this.tokens[this.index - 1];
    this.expect("operator", "(");
    const name = this.expect("name", undefined, "expected a loop variable");
    this.expect("keyword", "in");
    const iterable = this.expression();
    let end = null;
    if (this.check("operator", "..")) end = this.expression();
    this.expect("operator", ")");
    const body = this.statement();
    return { type: "For", name: name.value, iterable, end, body, line: start.line };
  }

  returnStatement() {
    const start = this.tokens[this.index - 1];
    let value = null;
    if (!this.at("operator", ";")) value = this.expression();
    this.expect("operator", ";");
    return { type: "Return", value, line: start.line };
  }

  expressionStatement() {
    const expression = this.expression();
    this.expect("operator", ";", "expected ; after the expression");
    return { type: "Expression", expression };
  }

  expression() {
    return this.assignment();
  }

  assignment() {
    const target = this.binary(1);
    const equals = this.check("operator", "=");
    if (!equals) return target;
    const value = this.assignment();
    if (target.type === "Name") return { type: "Assign", name: target.name, value, line: equals.line };
    if (target.type === "Index") return { type: "IndexAssign", object: target.object, index: target.index, value, line: equals.line };
    if (target.type === "Member") return { type: "MemberAssign", object: target.object, name: target.name, value, line: equals.line };
    throw new ParseError("cannot assign to this expression", equals);
  }

  binary(minPrecedence) {
    let left = this.unary();
    for (;;) {
      const token = this.peek();
      const precedence = BINARY_PRECEDENCE.get(token.value);
      if (precedence === undefined || precedence < minPrecedence) break;
      this.index += 1;
      const right = this.binary(precedence + 1);
      left = { type: "Binary", operator: token.value, left, right, line: token.line };
    }
    return left;
  }

  unary() {
    if (this.at("operator", "-") || this.at("operator", "!") || this.at("keyword", "not")) {
      const token = this.tokens[this.index];
      this.index += 1;
      return { type: "Unary", operator: token.value, operand: this.unary(), line: token.line };
    }
    return this.postfix();
  }

  postfix() {
    let expression = this.primary();
    for (;;) {
      if (this.check("operator", "(")) {
        const args = [];
        if (!this.at("operator", ")")) {
          do {
            args.push(this.expression());
          } while (this.check("operator", ","));
        }
        this.expect("operator", ")", "expected ) after the arguments");
        expression = { type: "Call", callee: expression, args, line: expression.line };
        continue;
      }
      if (this.check("operator", "[")) {
        const index = this.expression();
        this.expect("operator", "]");
        expression = { type: "Index", object: expression, index, line: expression.line };
        continue;
      }
      if (this.check("operator", ".")) {
        const name = this.expect("name", undefined, "expected a field name");
        expression = { type: "Member", object: expression, name: name.value, line: expression.line };
        continue;
      }
      if (this.check("operator", "?")) {
        expression = { type: "Try", value: expression, line: expression.line };
        continue;
      }
      return expression;
    }
  }

  primary() {
    const token = this.peek();
    if (token.type === "number" || token.type === "string") {
      this.index += 1;
      return { type: "Literal", value: token.value, line: token.line };
    }
    if (token.type === "keyword" && ["true", "false", "nil"].includes(token.value)) {
      this.index += 1;
      const value = token.value === "nil" ? null : token.value === "true";
      return { type: "Literal", value, line: token.line };
    }
    if (token.type === "name") {
      this.index += 1;
      return { type: "Name", name: token.value, line: token.line };
    }
    if (token.type === "keyword" && token.value === "fn") {
      this.index += 1;
      this.expect("operator", "(");
      const params = [];
      const annotations = [];
      if (!this.at("operator", ")")) {
        do {
          params.push(this.expect("name", undefined, "expected a parameter name").value);
          if (this.check("operator", ":")) annotations.push(this.typeExpression());
          else annotations.push(null);
        } while (this.check("operator", ","));
      }
      this.expect("operator", ")");
      let returns = null;
      if (this.check("operator", "->")) returns = this.typeExpression();
      const body = this.block();
      return { type: "Lambda", params, annotations, returns, body, line: token.line };
    }
    if (this.check("operator", "(")) {
      const expression = this.expression();
      this.expect("operator", ")", "expected ) to close the group");
      return expression;
    }
    if (this.check("operator", "[")) {
      const items = [];
      if (!this.at("operator", "]")) {
        do {
          items.push(this.expression());
        } while (this.check("operator", ","));
      }
      this.expect("operator", "]", "expected ] to close the list");
      return { type: "List", items, line: token.line };
    }
    if (this.check("operator", "{")) {
      const entries = [];
      if (!this.at("operator", "}")) {
        do {
          const keyToken = this.peek();
          let key;
          if (keyToken.type === "name" || keyToken.type === "string") {
            this.index += 1;
            key = keyToken.value;
          } else {
            throw new ParseError("expected a map key", keyToken);
          }
          this.expect("operator", ":");
          entries.push({ key, value: this.expression() });
        } while (this.check("operator", ","));
      }
      this.expect("operator", "}", "expected } to close the map");
      return { type: "Map", entries, line: token.line };
    }
    throw new ParseError(`unexpected ${token.type} ${JSON.stringify(token.value)}`, token);
  }
}

export function parse(source) {
  return new Parser(tokenize(source)).program();
}
