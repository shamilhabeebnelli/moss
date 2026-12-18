import { parse } from "./parser.js";
import { KEYWORDS } from "./lexer.js";

const PRECEDENCE = new Map([
  ["or", 1], ["||", 1],
  ["and", 2], ["&&", 2],
  ["==", 3], ["!=", 3],
  ["<", 4], ["<=", 4], [">", 4], [">=", 4],
  ["+", 5], ["-", 5],
  ["*", 6], ["/", 6], ["%", 6],
]);

const WORD_OPERATORS = new Set(["and", "or", "not"]);

const INDENT = "  ";

class Printer {
  constructor() {
    this.depth = 0;
  }

  pad() {
    return INDENT.repeat(this.depth);
  }

  line(text) {
    return `${this.pad()}${text}`;
  }

  program(node) {
    const parts = [];
    let previous = null;
    for (const statement of node.body) {
      const header = previous && (previous === "Module" || previous === "Use" || previous === "Import")
        && (statement.type === "Use" || statement.type === "Import");
      parts.push(`${parts.length && !header ? "\n" : ""}${this.statement(statement)}`);
      previous = statement.type;
    }
    return parts.join("\n");
  }

  body(node) {
    if (node.body.length === 0) return "{}";
    this.depth += 1;
    const inner = node.body.map((statement) => this.statement(statement)).join("\n");
    this.depth -= 1;
    return `{\n${inner}\n${this.pad()}}`;
  }

  statement(node) {
    switch (node.type) {
      case "Module":
        return this.line(`module ${node.name};`);
      case "Use":
        return this.line(`use ${quote(node.path)};`);
      case "Import":
        return this.line(`import ${quote(node.path)}${node.alias ? ` as ${node.alias}` : ""};`);
      case "Export":
        return this.line(`export ${this.statement(node.declaration).trimStart()}`);
      case "Let": {
        const annotation = node.annotation ? `: ${this.type(node.annotation)}` : "";
        const value = node.value ? ` = ${this.expression(node.value)}` : "";
        return this.line(`let ${node.name}${annotation}${value};`);
      }
      case "Function": {
        const params = node.params
          .map((name, index) => (node.annotations[index] ? `${name}: ${this.type(node.annotations[index])}` : name))
          .join(", ");
        const returns = node.returns ? ` -> ${this.type(node.returns)}` : "";
        return this.line(`fn ${node.name}(${params})${returns} ${this.body(node.body)}`);
      }
      case "If": {
        let text = this.line(`if (${this.expression(node.test)}) ${this.attached(node.consequent)}`);
        if (node.alternate) {
          if (node.alternate.type === "If") {
            text += ` else ${this.statement(node.alternate).trimStart()}`;
          } else {
            text += ` else ${this.attached(node.alternate)}`;
          }
        }
        return text;
      }
      case "While":
        return this.line(`while (${this.expression(node.test)}) ${this.attached(node.body)}`);
      case "For": {
        const end = node.end ? `..${this.expression(node.end)}` : "";
        return this.line(`for (${node.name} in ${this.expression(node.iterable)}${end}) ${this.attached(node.body)}`);
      }
      case "Return":
        return this.line(node.value ? `return ${this.expression(node.value)};` : "return;");
      case "Break":
        return this.line("break;");
      case "Continue":
        return this.line("continue;");
      case "Print":
        return this.line(`print ${this.expression(node.value)};`);
      case "Block":
        return this.line(this.body(node));
      case "Expression":
        return this.line(`${this.expression(node.expression)};`);
      default:
        throw new Error(`cannot format a ${node.type} statement`);
    }
  }

  attached(node) {
    if (node.type === "Block") return this.body(node);
    return this.statement(node).trimStart();
  }

  type(node) {
    if (node.name === "fn") {
      return `fn (${node.args.map((arg) => this.type(arg)).join(", ")}) -> ${this.type(node.returns)}`;
    }
    if (node.args && node.args.length > 0) {
      return `${node.name}<${node.args.map((arg) => this.type(arg)).join(", ")}>`;
    }
    return node.name;
  }

  expression(node, minimum = 0) {
    switch (node.type) {
      case "Literal":
        return literal(node.value);
      case "Name":
        return node.name;
      case "List":
        return `[${node.items.map((item) => this.expression(item)).join(", ")}]`;
      case "Map": {
        if (node.entries.length === 0) return "{}";
        const entries = node.entries
          .map((entry) => `${key(entry.key)}: ${this.expression(entry.value)}`)
          .join(", ");
        return `{ ${entries} }`;
      }
      case "Unary": {
        const operator = WORD_OPERATORS.has(node.operator) ? `${node.operator} ` : node.operator;
        const operand = node.operand.type === "Binary" ? `(${this.expression(node.operand)})` : this.expression(node.operand);
        return wrap(operator + operand, 7, minimum);
      }
      case "Binary": {
        const precedence = PRECEDENCE.get(node.operator);
        if (precedence === undefined) throw new Error(`cannot format the operator ${node.operator}`);
        const left = this.expression(node.left, precedence);
        const right = this.expression(node.right, precedence + 1);
        const operator = WORD_OPERATORS.has(node.operator) ? ` ${node.operator} ` : ` ${node.operator} `;
        return wrap(`${left}${operator}${right}`, precedence, minimum);
      }
      case "Assign":
        return wrap(`${node.name} = ${this.expression(node.value)}`, 0, minimum);
      case "IndexAssign":
        return wrap(`${this.target(node.object)}[${this.expression(node.index)}] = ${this.expression(node.value)}`, 0, minimum);
      case "MemberAssign":
        return wrap(`${this.target(node.object)}.${node.name} = ${this.expression(node.value)}`, 0, minimum);
      case "Call":
        return wrap(`${this.target(node.callee)}(${node.args.map((arg) => this.expression(arg)).join(", ")})`, 8, minimum);
      case "Index":
        return wrap(`${this.target(node.object)}[${this.expression(node.index)}]`, 8, minimum);
      case "Member":
        return wrap(`${this.target(node.object)}.${node.name}`, 8, minimum);
      case "Try":
        return wrap(`${this.target(node.value)}?`, 8, minimum);
      case "Lambda": {
        const params = node.params
          .map((name, index) => (node.annotations[index] ? `${name}: ${this.type(node.annotations[index])}` : name))
          .join(", ");
        const returns = node.returns ? ` -> ${this.type(node.returns)}` : "";
        return `fn (${params})${returns} ${this.body(node.body)}`;
      }
      default:
        throw new Error(`cannot format a ${node.type} expression`);
    }
  }

  target(node) {
    const text = this.expression(node);
    if (node.type === "Binary" || node.type === "Unary" || node.type === "Lambda" || node.type === "Assign") {
      return `(${text})`;
    }
    return text;
  }
}

function wrap(text, precedence, minimum) {
  return precedence < minimum ? `(${text})` : text;
}

function quote(text) {
  let out = "";
  for (const character of text) {
    if (character === "\\") out += "\\\\";
    else if (character === "\"") out += "\\\"";
    else if (character === "\n") out += "\\n";
    else if (character === "\t") out += "\\t";
    else if (character === "\r") out += "\\r";
    else if (character === "\0") out += "\\0";
    else out += character;
  }
  return `"${out}"`;
}

function literal(value) {
  if (value === null) return "nil";
  if (value === true) return "true";
  if (value === false) return "false";
  if (typeof value === "number") {
    if (Number.isInteger(value)) return String(value);
    return String(value);
  }
  return quote(String(value));
}

function key(name) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !KEYWORDS.has(name) ? name : quote(name);
}

export function format(source) {
  const program = parse(source);
  const text = new Printer().program(program);
  return text.length > 0 ? `${text}\n` : "";
}

export function formatCheck(source) {
  return format(source) === source;
}
