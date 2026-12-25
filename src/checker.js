import { ANY, compatible, describe, inner, isFunction, isList, isMap, isResult, join, signature, typeFromNode } from "./types.js";

export class CheckError extends Error {
  constructor(message, line) {
    super(`${message} at line ${line}`);
    this.name = "CheckError";
    this.line = line;
  }
}

const BUILTIN_TYPES = new Map([
  ["len", "fn(any) -> number"], ["str", "fn(any) -> string"], ["num", "fn(any) -> number"],
  ["type", "fn(any) -> string"], ["push", "fn(list<any>, any) -> list<any>"],
  ["pop", "fn(list<any>) -> any"], ["keys", "fn(map<any>) -> list<string>"],
  ["has", "fn(any, any) -> boolean"], ["split", "fn(string, string) -> list<string>"],
  ["join", "fn(list<any>, string) -> string"], ["upper", "fn(string) -> string"],
  ["lower", "fn(string) -> string"], ["trim", "fn(string) -> string"],
  ["contains", "fn(string, string) -> boolean"], ["replace", "fn(string, string, string) -> string"],
  ["slice", "fn(any, number, number) -> any"], ["sort", "fn(list<any>) -> list<any>"],
  ["reverse", "fn(list<any>) -> list<any>"], ["sum", "fn(list<number>) -> number"],
  ["json_parse", "fn(string) -> any"], ["json_stringify", "fn(any) -> string"],
  ["abs", "fn(number) -> number"], ["floor", "fn(number) -> number"], ["ceil", "fn(number) -> number"],
  ["round", "fn(number) -> number"], ["sqrt", "fn(number) -> number"],
  ["min", "fn(number, number) -> number"], ["max", "fn(number, number) -> number"],
  ["clock", "fn() -> number"], ["print", "fn(any) -> nil"],
  ["text", "fn(any) -> map<string>"], ["html", "fn(any) -> map<string>"], ["json", "fn(any) -> map<string>"],
  ["status", "fn(number, map<string>) -> map<string>"], ["redirect", "fn(string) -> map<string>"],
  ["query", "fn(map<string>, string, any) -> any"], ["serve", "fn(number, fn(any) -> any) -> nil"],
  ["ok", "fn(any) -> result<any>"], ["err", "fn(string) -> result<any>"],
  ["is_ok", "fn(result<any>) -> boolean"], ["is_err", "fn(result<any>) -> boolean"],
  ["unwrap", "fn(result<any>) -> any"], ["unwrap_or", "fn(result<any>, any) -> any"],
  ["error_of", "fn(result<any>) -> any"],
  ["parse_number", "fn(any) -> result<number>"],
  ["sleep", "fn(number) -> nil"],
  ["read_file", "fn(string) -> result<string>"], ["args", "fn() -> list<string>"],
  ["write_file", "fn(string, string) -> result<nil>"], ["append_file", "fn(string, string) -> result<nil>"],
  ["read_bytes", "fn(string) -> result<bytes>"], ["write_bytes", "fn(string, bytes) -> result<nil>"],
  ["inflate", "fn(bytes) -> result<bytes>"], ["deflate", "fn(bytes) -> result<bytes>"],
  ["deflate_raw", "fn(bytes) -> result<bytes>"],
  ["append_bytes", "fn(string, bytes) -> result<nil>"],
  ["list_dir", "fn(string) -> result<list<string>>"], ["make_dir", "fn(string) -> result<nil>"],
  ["remove_file", "fn(string) -> result<nil>"], ["rename_file", "fn(string, string) -> result<nil>"],
  ["file_size", "fn(string) -> result<number>"],
  ["http_get", "fn(string, any) -> result<map<any>>"],
  ["http_post", "fn(string, any, any) -> result<map<any>>"],
  ["parse_json", "fn(any) -> result<any>"],
  ["env", "fn(string) -> any"],
  ["run", "fn(list<string>, number) -> result<map<any>>"],
  ["gc", "fn() -> number"], ["heap_stats", "fn() -> map<number>"],
  ["test", "fn(string, fn() -> any) -> nil"], ["assert_equal", "fn(any, any) -> nil"],
  ["assert_true", "fn(boolean) -> nil"],
  ["bytes_from_codes", "fn(list<number>) -> bytes"],
  ["bytes_codes", "fn(bytes) -> list<number>"],
  ["bytes_len", "fn(bytes) -> number"],
  ["bytes_slice", "fn(bytes, number, number) -> bytes"],
  ["bytes_join", "fn(list<any>) -> bytes"],
  ["bytes_from_text", "fn(string) -> bytes"],
  ["bytes_text", "fn(bytes) -> result<string>"],
  ["base64_encode", "fn(bytes) -> string"],
  ["base64_decode", "fn(string) -> result<bytes>"],
  ["http_get_bytes", "fn(string, any) -> result<map<any>>"],
  ["http_post_bytes", "fn(string, any, bytes) -> result<map<any>>"],
  ["http_post_bytes_for", "fn(string, any, bytes, number) -> result<map<any>>"],
  ["http_get_bytes_for", "fn(string, any, number) -> result<map<any>>"],
]);

class Scope {
  constructor(parent = null) {
    this.parent = parent;
    this.names = new Map();
  }

  declare(name, entry) {
    this.names.set(name, entry);
  }

  lookup(name) {
    let scope = this;
    while (scope) {
      if (scope.names.has(name)) return scope.names.get(name);
      scope = scope.parent;
    }
    return null;
  }
}

class Checker {
  constructor() {
    this.warnings = [];
    this.functionStack = [];
    this.globals = new Scope();
    for (const [name, type] of BUILTIN_TYPES) this.globals.declare(name, { kind: "builtin", type });
    this.scope = this.globals;
  }

  check(program) {
    for (const statement of program.body) {
      if (statement.type === "Function") this.globals.declare(statement.name, { kind: "fn", type: this.signatureOf(statement) });
      if (statement.type === "Let") this.globals.declare(statement.name, { kind: "let", type: ANY });
    }
    for (const statement of program.body) this.statement(statement);
    return { warnings: this.warnings };
  }

  signatureOf(node) {
    const params = node.params.map((_, index) => typeFromNode((node.annotations || [])[index]));
    const returns = node.returns ? typeFromNode(node.returns) : ANY;
    return `fn(${params.join(", ")}) -> ${returns}`;
  }

  enter() {
    this.scope = new Scope(this.scope);
  }

  exit() {
    this.scope = this.scope.parent;
  }

  checkBinding(declared, node, valueNode, valueType, line, what) {
    if (valueNode && isList(declared) && valueNode.type === "List") {
      valueNode.items.forEach((item, index) => {
        this.expectType(inner(declared), this.expression(item), item.line || line, `item ${index + 1} of ${what}`);
      });
      return;
    }
    if (valueNode && isMap(declared) && valueNode.type === "Map") {
      valueNode.entries.forEach((entry) => {
        this.expectType(inner(declared), this.expression(entry.value), line, `${what}.${entry.key}`);
      });
      return;
    }
    this.expectType(declared, valueType, line, what);
  }

  expectType(wanted, given, line, what) {
    if (!compatible(wanted, given)) {
      throw new CheckError(`${what} wants ${describe(wanted)} and is given ${describe(given)}`, line);
    }
  }

  statement(node) {
    switch (node.type) {
      case "Let": {
        const valueType = node.value ? this.expression(node.value) : "nil";
        const declared = node.annotation ? typeFromNode(node.annotation) : valueType;
        if (node.annotation) this.checkBinding(declared, node, node.value, valueType, node.line, `let ${node.name}`);
        this.scope.declare(node.name, { kind: "let", type: declared });
        return;
      }
      case "Function": {
        const entry = this.scope.lookup(node.name);
        if (entry) entry.type = this.signatureOf(node);
        else this.scope.declare(node.name, { kind: "fn", type: this.signatureOf(node) });
        this.function(node, node.name);
        return;
      }
      case "Print":
        this.expression(node.value);
        return;
      case "Expression":
        this.expression(node.expression);
        return;
      case "Block":
        this.enter();
        for (const statement of node.body) this.statement(statement);
        this.exit();
        return;
      case "If":
        this.expression(node.test);
        this.statement(node.consequent);
        if (node.alternate) this.statement(node.alternate);
        return;
      case "While":
        this.expression(node.test);
        this.statement(node.body);
        return;
      case "For": {
        const iterableType = this.expression(node.iterable);
        if (node.end) this.expression(node.end);
        let itemType = "number";
        if (!node.end) itemType = isList(iterableType) ? inner(iterableType) : ANY;
        this.enter();
        this.scope.declare(node.name, { kind: "let", type: itemType });
        this.statement(node.body);
        this.exit();
        return;
      }
      case "Return": {
        if (this.functionStack.length === 0) throw new CheckError("return outside a function", node.line);
        const frame = this.functionStack[this.functionStack.length - 1];
        const given = node.value ? this.expression(node.value) : "nil";
        if (frame.returns !== ANY) this.expectType(frame.returns, given, node.line, "this function's return");
        frame.seen.push(given);
        return;
      }
      case "Break":
      case "Continue":
        return;
      case "Use":
        throw new CheckError(`use "${node.path}" was not resolved: the playground has no files to read`, node.line);
      default:
        throw new CheckError(`cannot check ${node.type}`, node.line || 0);
    }
  }

  function(node, name) {
    const hasReturn = JSON.stringify(node.body).includes('"Return"');
    if (!hasReturn && node.returns && typeFromNode(node.returns) !== "nil") {
      throw new CheckError(`fn ${name} says it returns ${describe(typeFromNode(node.returns))} but never returns`, node.line);
    }
    if (!hasReturn) this.warnings.push(`fn ${name} never returns a value, so it gives back nil`);
    const frame = { returns: node.returns ? typeFromNode(node.returns) : ANY, seen: [] };
    this.functionStack.push(frame);
    this.enter();
    node.params.forEach((param, index) => {
      this.scope.declare(param, { kind: "param", type: typeFromNode((node.annotations || [])[index]) });
    });
    for (const statement of node.body.body) this.statement(statement);
    this.exit();
    this.functionStack.pop();
    const entry = this.scope.lookup(name);
    if (entry && entry.kind === "fn" && !node.returns && frame.seen.length) {
      entry.type = `fn(${node.params.map((_, index) => typeFromNode((node.annotations || [])[index])).join(", ")}) -> ${frame.seen.reduce((left, right) => join(left, right))}`;
    }
    return frame;
  }

  expression(node) {
    switch (node.type) {
      case "Literal":
        if (node.value === null) return "nil";
        return typeof node.value === "boolean" ? "boolean" : typeof node.value === "number" ? "number" : "string";
      case "Name": {
        const entry = this.scope.lookup(node.name);
        if (!entry) throw new CheckError(`undefined name ${node.name}`, node.line);
        return entry.type || ANY;
      }
      case "Assign": {
        const entry = this.scope.lookup(node.name);
        if (!entry) throw new CheckError(`cannot assign to undefined name ${node.name}`, node.line);
        const valueType = this.expression(node.value);
        if (entry.type && entry.type !== ANY) this.expectType(entry.type, valueType, node.line, node.name);
        return valueType;
      }
      case "Binary":
        return this.binary(node);
      case "Unary": {
        const operand = this.expression(node.operand);
        if (node.operator === "-") {
          this.expectType("number", operand, node.line, "negation");
          return "number";
        }
        return "boolean";
      }
      case "List": {
        const items = node.items.map((item) => this.expression(item));
        if (items.length === 0) return `list<${ANY}>`;
        return `list<${items.reduce((left, right) => join(left, right), ANY)}>`;
      }
      case "Map": {
        const values = node.entries.map((entry) => this.expression(entry.value));
        if (values.length === 0) return `map<${ANY}>`;
        return `map<${values.reduce((left, right) => join(left, right), ANY)}>`;
      }
      case "Index": {
        const object = this.expression(node.object);
        this.expression(node.index);
        if (isList(object)) return inner(object);
        if (isMap(object)) return inner(object);
        if (object === "string") return "string";
        return ANY;
      }
      case "IndexAssign": {
        const object = this.expression(node.object);
        this.expression(node.index);
        const value = this.expression(node.value);
        if (isList(object)) this.expectType(inner(object), value, node.line, "a list item");
        if (isMap(object)) this.expectType(inner(object), value, node.line, "a map value");
        return value;
      }
      case "Member": {
        const object = this.expression(node.object);
        return isMap(object) ? inner(object) : ANY;
      }
      case "MemberAssign": {
        const object = this.expression(node.object);
        const value = this.expression(node.value);
        if (isMap(object)) this.expectType(inner(object), value, node.line, `.${node.name}`);
        return value;
      }
      case "Try": {
        const valueType = this.expression(node.value);
        const frame = this.functionStack[this.functionStack.length - 1];
        if (!frame) throw new CheckError("? can only be used inside a function", node.line);
        if (frame.returns !== ANY && !isResult(frame.returns)) {
          throw new CheckError(`? needs a function that returns a result, and this one returns ${describe(frame.returns)}`, node.line);
        }
        if (valueType !== ANY && !isResult(valueType)) {
          throw new CheckError(`? needs a result and is given ${describe(valueType)}`, node.line);
        }
        return inner(valueType);
      }
      case "Call":
        return this.call(node);
      case "Lambda": {
        this.function(node, "<lambda>");
        return this.signatureOf(node);
      }
      default:
        throw new CheckError(`cannot check expression ${node.type}`, node.line || 0);
    }
  }

  binary(node) {
    const left = this.expression(node.left);
    const right = this.expression(node.right);
    const operator = node.operator;
    if (operator === "and" || operator === "or" || operator === "&&" || operator === "||") return "boolean";
    if (operator === "==" || operator === "!=") return "boolean";
    if (["<", "<=", ">", ">="].includes(operator)) {
      if (left !== ANY && right !== ANY && left !== right) {
        throw new CheckError(`cannot compare ${describe(left)} and ${describe(right)}`, node.line);
      }
      return "boolean";
    }
    if (operator === "+") {
      if (left === ANY || right === ANY) return ANY;
      if (left === "number" && right === "number") return "number";
      if (left === "string" || right === "string") return "string";
      if (isList(left) && isList(right)) return `list<${join(inner(left), inner(right))}>`;
      throw new CheckError(`cannot add ${describe(left)} and ${describe(right)}`, node.line);
    }
    if (["-", "*", "/", "%"].includes(operator)) {
      if (left !== ANY && left !== "number") throw new CheckError(`${operator} needs numbers and is given ${describe(left)}`, node.line);
      if (right !== ANY && right !== "number") throw new CheckError(`${operator} needs numbers and is given ${describe(right)}`, node.line);
      return "number";
    }
    return ANY;
  }

  call(node) {
    const callee = this.expression(node.callee);
    const args = node.args.map((arg) => this.expression(arg));
    if (node.callee.type === "Name") {
      const entry = this.scope.lookup(node.callee.name);
      if (entry && entry.type && isFunction(entry.type)) {
        const shape = signature(entry.type);
        if (shape.params.length !== args.length) {
          throw new CheckError(`${node.callee.name} takes ${shape.params.length} argument(s) and is given ${args.length}`, node.line);
        }
        shape.params.forEach((wanted, index) => {
          this.expectType(wanted, args[index], node.line, `argument ${index + 1} of ${node.callee.name}`);
        });
        return refineBuiltin(node.callee.name, args, shape.returns);
      }
    }
    if (isFunction(callee)) {
      const shape = signature(callee);
      if (shape.params.length === args.length) {
        shape.params.forEach((wanted, index) => this.expectType(wanted, args[index], node.line, `argument ${index + 1}`));
        return shape.returns;
      }
    }
    return ANY;
  }
}

function refineBuiltin(name, args, fallback) {
  if (name === "ok" && args.length === 1) return `result<${args[0]}>`;
  if ((name === "unwrap" || name === "unwrap_or") && args.length && isResult(args[0])) return inner(args[0]);
  return fallback;
}

export function check(program) {
  return new Checker().check(program);
}
