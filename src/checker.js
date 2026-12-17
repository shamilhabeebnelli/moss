export class CheckError extends Error {
  constructor(message, line) {
    super(`${message} at line ${line}`);
    this.name = "CheckError";
    this.line = line;
  }
}

import { createBuiltins } from "./vm.js";

const BUILTIN_ARITY = new Map(
  [...createBuiltins([]).entries()].map(([name, builtin]) => [name, builtin.arity]),
);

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
    this.functionDepth = 0;
    this.globals = new Scope();
    for (const [name, arity] of BUILTIN_ARITY) this.globals.declare(name, { kind: "builtin", arity });
    this.scope = this.globals;
  }

  check(program) {
    for (const statement of program.body) {
      if (statement.type === "Function") this.globals.declare(statement.name, { kind: "fn", arity: statement.params.length });
      if (statement.type === "Let") this.globals.declare(statement.name, { kind: "let" });
    }
    for (const statement of program.body) this.statement(statement);
    return { warnings: this.warnings };
  }

  enter() {
    this.scope = new Scope(this.scope);
  }

  exit() {
    this.scope = this.scope.parent;
  }

  statement(node) {
    switch (node.type) {
      case "Let": {
        if (node.value) this.expression(node.value);
        this.scope.declare(node.name, { kind: "let" });
        return;
      }
      case "Function": {
        this.scope.declare(node.name, { kind: "fn", arity: node.params.length });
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
        this.expression(node.iterable);
        if (node.end) this.expression(node.end);
        this.enter();
        this.scope.declare(node.name, { kind: "let" });
        this.statement(node.body);
        this.exit();
        return;
      }
      case "Return":
        if (this.functionDepth === 0) throw new CheckError("return outside a function", node.line);
        if (node.value) this.expression(node.value);
        return;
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
    if (!hasReturn) this.warnings.push(`fn ${name} never returns a value, so it gives back nil`);
    this.functionDepth += 1;
    this.enter();
    for (const param of node.params) this.scope.declare(param, { kind: "param" });
    for (const statement of node.body.body) this.statement(statement);
    this.exit();
    this.functionDepth -= 1;
  }

  expression(node) {
    switch (node.type) {
      case "Literal":
        return;
      case "Name": {
        if (!this.scope.lookup(node.name)) throw new CheckError(`undefined name ${node.name}`, node.line);
        return;
      }
      case "Assign": {
        if (!this.scope.lookup(node.name)) throw new CheckError(`cannot assign to undefined name ${node.name}`, node.line);
        this.expression(node.value);
        return;
      }
      case "Binary":
        this.expression(node.left);
        this.expression(node.right);
        return;
      case "Unary":
        this.expression(node.operand);
        return;
      case "List":
        for (const item of node.items) this.expression(item);
        return;
      case "Map":
        for (const entry of node.entries) this.expression(entry.value);
        return;
      case "Index":
        this.expression(node.object);
        this.expression(node.index);
        return;
      case "IndexAssign":
        this.expression(node.object);
        this.expression(node.index);
        this.expression(node.value);
        return;
      case "Member":
        this.expression(node.object);
        return;
      case "MemberAssign":
        this.expression(node.object);
        this.expression(node.value);
        return;
      case "Call": {
        this.expression(node.callee);
        for (const arg of node.args) this.expression(arg);
        if (node.callee.type === "Name") {
          const entry = this.scope.lookup(node.callee.name);
          if (entry && (entry.kind === "fn" || entry.kind === "builtin") && entry.arity !== node.args.length) {
            throw new CheckError(`${node.callee.name} takes ${entry.arity} argument(s) and is given ${node.args.length}`, node.line);
          }
        }
        return;
      }
      case "Lambda": {
        this.function(node, "<lambda>");
        return;
      }
      default:
        throw new CheckError(`cannot check expression ${node.type}`, node.line || 0);
    }
  }
}

export function check(program) {
  return new Checker().check(program);
}
