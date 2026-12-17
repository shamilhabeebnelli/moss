export class LintWarning {
  constructor(message, line, rule) {
    this.message = message;
    this.line = line;
    this.rule = rule;
  }

  toString() {
    return `line ${this.line}: ${this.message} (${this.rule})`;
  }
}

class Scope {
  constructor(parent = null) {
    this.parent = parent;
    this.names = new Map();
  }

  declare(name, line, kind) {
    this.names.set(name, { name, line, kind, used: false });
  }

  find(name) {
    let scope = this;
    while (scope) {
      if (scope.names.has(name)) return scope.names.get(name);
      scope = scope.parent;
    }
    return null;
  }

  shadowedBy(name) {
    let scope = this.parent;
    while (scope) {
      if (scope.names.has(name)) return scope.names.get(name);
      scope = scope.parent;
    }
    return null;
  }

  all() {
    return [...this.names.values()];
  }
}

const TERMINAL = new Set(["Return", "Break", "Continue"]);

class Linter {
  constructor() {
    this.warnings = [];
    this.scopes = [];
  }

  warn(message, line, rule) {
    this.warnings.push(new LintWarning(message, line, rule));
  }

  push(parent) {
    const scope = new Scope(parent);
    this.scopes.push(scope);
    return scope;
  }

  pop() {
    const scope = this.scopes.pop();
    for (const entry of scope.all()) {
      if (entry.used) continue;
      if (entry.name.startsWith("_")) continue;
      if (entry.kind === "export") continue;
      if (entry.kind !== "let") continue;
      this.warn(`the variable ${entry.name} is never used`, entry.line, "unused");
    }
  }

  use(name) {
    for (let index = this.scopes.length - 1; index >= 0; index -= 1) {
      const entry = this.scopes[index].names.get(name);
      if (entry) {
        entry.used = true;
        return;
      }
    }
  }

  declare(scope, name, line, kind) {
    if (scope.names.has(name)) {
      this.warn(`${name} is declared twice in the same block`, line, "duplicate");
      return;
    }
    const outer = scope.shadowedBy(name);
    if (outer && !name.startsWith("_")) {
      this.warn(`${name} hides the ${outer.kind} of the same name declared on line ${outer.line}`, line, "shadow");
    }
    scope.declare(name, line, kind);
  }

  program(node) {
    const scope = this.push(null);
    this.statements(node.body, scope);
    this.pop();
    return this.warnings;
  }

  statements(body, scope) {
    let terminal = null;
    for (const statement of body) {
      if (terminal) {
        const leaving = terminal.type === "Return" ? "return" : terminal.type.toLowerCase();
        this.warn(`this line can never run, the ${leaving} above it always leaves first`, statement.line || terminal.line, "unreachable");
        break;
      }
      if (TERMINAL.has(statement.type)) terminal = statement;
      this.statement(statement, scope);
    }
  }

  statement(node, scope) {
    switch (node.type) {
      case "Let": {
        if (node.value) this.expression(node.value, scope);
        this.declare(scope, node.name, node.line, "let");
        return;
      }
      case "Export": {
        const declaration = node.declaration;
        if (declaration.type === "Let") {
          if (declaration.value) this.expression(declaration.value, scope);
          this.declare(scope, declaration.name, declaration.line, "export");
          return;
        }
        this.functionDeclaration(declaration, scope, "export");
        return;
      }
      case "Function":
        this.functionDeclaration(node, scope, "function");
        return;
      case "If":
        this.expression(node.test, scope);
        this.statement(node.consequent, scope);
        if (node.alternate) this.statement(node.alternate, scope);
        return;
      case "While":
        this.expression(node.test, scope);
        this.statement(node.body, scope);
        return;
      case "For": {
        this.expression(node.iterable, scope);
        if (node.end) this.expression(node.end, scope);
        const inner = this.push(scope);
        this.declare(inner, node.name, node.line, "loop");
        this.statement(node.body, inner);
        this.pop();
        return;
      }
      case "Return":
        if (node.value) this.expression(node.value, scope);
        return;
      case "Print":
        this.expression(node.value, scope);
        return;
      case "Expression":
        this.expression(node.expression, scope);
        return;
      case "Block": {
        const inner = this.push(scope);
        this.statements(node.body, inner);
        this.pop();
        return;
      }
      default:
        return;
    }
  }

  functionDeclaration(node, scope, kind) {
    this.declare(scope, node.name, node.line, kind);
    const inner = this.push(scope);
    node.params.forEach((name, index) => this.declare(inner, name, node.line, "param"));
    this.statements(node.body.body, inner);
    this.pop();
  }

  expression(node, scope) {
    if (!node) return;
    switch (node.type) {
      case "Name":
        this.use(node.name);
        return;
      case "Literal":
        return;
      case "List":
        for (const item of node.items) this.expression(item, scope);
        return;
      case "Map":
        for (const entry of node.entries) this.expression(entry.value, scope);
        return;
      case "Unary":
        this.expression(node.operand, scope);
        return;
      case "Binary":
        this.expression(node.left, scope);
        this.expression(node.right, scope);
        return;
      case "Assign":
        this.use(node.name);
        this.expression(node.value, scope);
        return;
      case "IndexAssign":
        this.expression(node.object, scope);
        this.expression(node.index, scope);
        this.expression(node.value, scope);
        return;
      case "MemberAssign":
        this.expression(node.object, scope);
        this.expression(node.value, scope);
        return;
      case "Call":
        this.expression(node.callee, scope);
        for (const arg of node.args) this.expression(arg, scope);
        return;
      case "Index":
        this.expression(node.object, scope);
        this.expression(node.index, scope);
        return;
      case "Member":
        this.expression(node.object, scope);
        return;
      case "Try":
        this.expression(node.value, scope);
        return;
      case "Lambda": {
        const inner = this.push(scope);
        node.params.forEach((name) => this.declare(inner, name, node.line, "param"));
        this.statements(node.body.body, inner);
        this.pop();
        return;
      }
      default:
        return;
    }
  }
}

export function lint(program) {
  return new Linter().program(program);
}
