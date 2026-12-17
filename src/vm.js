export class RuntimeError extends Error {
  constructor(message, line) {
    super(`${message} at line ${line}`);
    this.name = "RuntimeError";
    this.line = line;
  }
}

class Environment {
  constructor(parent = null) {
    this.parent = parent;
    this.vars = new Map();
  }

  define(name, value) {
    this.vars.set(name, value);
  }

  find(name) {
    let scope = this;
    while (scope) {
      if (scope.vars.has(name)) return scope;
      scope = scope.parent;
    }
    return null;
  }

  get(name, line) {
    const scope = this.find(name);
    if (!scope) throw new RuntimeError(`undefined name ${name}`, line);
    return scope.vars.get(name);
  }

  set(name, value, line) {
    const scope = this.find(name);
    if (!scope) throw new RuntimeError(`cannot assign to undefined name ${name}`, line);
    scope.vars.set(name, value);
    return value;
  }
}

const isNumber = (value) => typeof value === "number";
const isString = (value) => typeof value === "string";
const isList = (value) => Array.isArray(value);
const isMap = (value) => value instanceof Map;
const isFunction = (value) => value && value.__mossFunction === true;

const typeName = (value) => {
  if (value === null || value === undefined) return "nil";
  if (isNumber(value)) return "number";
  if (isString(value)) return "string";
  if (typeof value === "boolean") return "boolean";
  if (isList(value)) return "list";
  if (isMap(value)) return "map";
  if (isFunction(value)) return "function";
  return "unknown";
};

export const formatValue = (value) => {
  if (value === null || value === undefined) return "nil";
  if (isNumber(value)) return Number.isInteger(value) ? String(value) : String(Math.round(value * 1e10) / 1e10);
  if (isString(value)) return value;
  if (typeof value === "boolean") return value ? "true" : "false";
  if (isList(value)) return `[${value.map(formatValue).join(", ")}]`;
  if (isMap(value)) return `{${[...value.entries()].map(([k, v]) => `${k}: ${formatValue(v)}`).join(", ")}}`;
  if (isFunction(value)) return `<fn ${value.name}>`;
  return String(value);
};

const truthy = (value) => {
  if (value === null || value === undefined) return false;
  if (value === false) return false;
  return true;
};

const equal = (left, right) => {
  if (isNumber(left) && isNumber(right)) return left === right;
  if (isString(left) && isString(right)) return left === right;
  if (typeof left === "boolean" || typeof right === "boolean") return left === right;
  if (left === null || left === undefined) return right === null || right === undefined;
  return left === right;
};

export function createBuiltins(output) {
  const builtins = new Map();
  const define = (name, arity, fn) => {
    builtins.set(name, { __mossFunction: true, builtin: true, name, arity, fn });
  };

  define("len", 1, (args, line) => {
    const value = args[0];
    if (isString(value) || isList(value)) return value.length;
    if (isMap(value)) return value.size;
    throw new RuntimeError(`len() cannot measure a ${typeName(value)}`, line);
  });

  define("str", 1, (args) => formatValue(args[0]));
  define("num", 1, (args, line) => {
    const value = args[0];
    if (isNumber(value)) return value;
    if (isString(value)) {
      const parsed = Number(value.trim());
      if (Number.isNaN(parsed)) throw new RuntimeError(`num() cannot read ${JSON.stringify(value)}`, line);
      return parsed;
    }
    throw new RuntimeError(`num() cannot convert a ${typeName(value)}`, line);
  });
  define("type", 1, (args) => typeName(args[0]));

  define("push", 2, (args, line) => {
    const [list, value] = args;
    if (!isList(list)) throw new RuntimeError(`push() needs a list, got a ${typeName(list)}`, line);
    list.push(value);
    return list;
  });

  define("pop", 1, (args, line) => {
    const [list] = args;
    if (!isList(list)) throw new RuntimeError(`pop() needs a list, got a ${typeName(list)}`, line);
    return list.length ? list.pop() : null;
  });

  define("keys", 1, (args, line) => {
    const [value] = args;
    if (!isMap(value)) throw new RuntimeError(`keys() needs a map, got a ${typeName(value)}`, line);
    return [...value.keys()];
  });

  define("has", 2, (args, line) => {
    const [value, key] = args;
    if (isMap(value)) return value.has(key);
    if (isList(value)) return isNumber(key) && key >= 0 && key < value.length;
    throw new RuntimeError(`has() needs a map or a list, got a ${typeName(value)}`, line);
  });

  define("split", 2, (args, line) => {
    const [text, separator] = args;
    if (!isString(text) || !isString(separator)) throw new RuntimeError("split() needs two strings", line);
    return text.split(separator);
  });

  define("join", 2, (args, line) => {
    const [list, separator] = args;
    if (!isList(list) || !isString(separator)) throw new RuntimeError("join() needs a list and a string", line);
    return list.map(formatValue).join(separator);
  });

  define("upper", 1, (args, line) => {
    if (!isString(args[0])) throw new RuntimeError("upper() needs a string", line);
    return args[0].toUpperCase();
  });

  define("lower", 1, (args, line) => {
    if (!isString(args[0])) throw new RuntimeError("lower() needs a string", line);
    return args[0].toLowerCase();
  });

  define("print", 1, (args) => {
    output.push(formatValue(args[0]));
    return null;
  });

  return builtins;
}

export function run(bytecode, options = {}) {
  const output = options.output || [];
  const maxSteps = options.maxSteps || 5_000_000;
  const { constants } = bytecode;
  let code = bytecode.code;
  let lines = bytecode.lines;
  const stack = [];
  const globals = new Environment();
  const builtins = createBuiltins(output);
  for (const [name, fn] of builtins) globals.define(name, fn);

  let environment = globals;
  let frames = [];
  let pointer = 0;
  let steps = 0;

  const pop = () => stack.pop();
  const lineAt = (at) => lines[at] || 0;

  while (pointer < code.length) {
    steps += 1;
    if (steps > maxSteps) throw new RuntimeError("the program ran too long and was stopped", lineAt(pointer));
    const [op, operand] = code[pointer];
    const line = lineAt(pointer);
    pointer += 1;

    switch (op) {
      case "CONST":
        stack.push(constants[operand]);
        break;
      case "NIL":
        stack.push(null);
        break;
      case "TRUE":
        stack.push(true);
        break;
      case "FALSE":
        stack.push(false);
        break;
      case "GET":
        stack.push(environment.get(constants[operand], line));
        break;
      case "SET": {
        const value = stack[stack.length - 1];
        environment.set(constants[operand], value, line);
        break;
      }
      case "DEFINE":
        environment.define(constants[operand], pop());
        break;
      case "ENTER_SCOPE":
        environment = new Environment(environment);
        break;
      case "EXIT_SCOPE":
        environment = environment.parent || environment;
        break;
      case "POP":
        pop();
        break;
      case "DUP":
        stack.push(stack[stack.length - 1]);
        break;
      case "ADD": {
        const right = pop();
        const left = pop();
        if (isNumber(left) && isNumber(right)) stack.push(left + right);
        else if (isString(left) || isString(right)) stack.push(formatValue(left) + formatValue(right));
        else if (isList(left) && isList(right)) stack.push([...left, ...right]);
        else throw new RuntimeError(`cannot add a ${typeName(left)} and a ${typeName(right)}`, line);
        break;
      }
      case "SUB":
      case "MUL":
      case "DIV":
      case "MOD": {
        const right = pop();
        const left = pop();
        if (!isNumber(left) || !isNumber(right)) {
          throw new RuntimeError(`${op.toLowerCase()} needs numbers, got ${typeName(left)} and ${typeName(right)}`, line);
        }
        if (op === "SUB") stack.push(left - right);
        if (op === "MUL") stack.push(left * right);
        if (op === "DIV") {
          if (right === 0) throw new RuntimeError("division by zero", line);
          stack.push(left / right);
        }
        if (op === "MOD") {
          if (right === 0) throw new RuntimeError("division by zero", line);
          stack.push(left % right);
        }
        break;
      }
      case "NEG": {
        const value = pop();
        if (!isNumber(value)) throw new RuntimeError(`cannot negate a ${typeName(value)}`, line);
        stack.push(-value);
        break;
      }
      case "NOT":
        stack.push(!truthy(pop()));
        break;
      case "EQ": {
        const right = pop();
        stack.push(equal(pop(), right));
        break;
      }
      case "NE": {
        const right = pop();
        stack.push(!equal(pop(), right));
        break;
      }
      case "LT":
      case "LE":
      case "GT":
      case "GE": {
        const right = pop();
        const left = pop();
        const comparable = (isNumber(left) && isNumber(right)) || (isString(left) && isString(right));
        if (!comparable) throw new RuntimeError(`cannot compare a ${typeName(left)} and a ${typeName(right)}`, line);
        if (op === "LT") stack.push(left < right);
        if (op === "LE") stack.push(left <= right);
        if (op === "GT") stack.push(left > right);
        if (op === "GE") stack.push(left >= right);
        break;
      }
      case "JUMP":
        pointer = operand;
        break;
      case "JUMP_IF_FALSE":
        if (!truthy(pop())) pointer = operand;
        break;
      case "JUMP_IF_FALSE_KEEP":
        if (!truthy(stack[stack.length - 1])) pointer = operand;
        break;
      case "JUMP_IF_TRUE_KEEP":
        if (truthy(stack[stack.length - 1])) pointer = operand;
        break;
      case "CLOSURE": {
        const fn = constants[operand];
        stack.push({ ...fn, __mossFunction: true, closure: environment });
        break;
      }
      case "CALL": {
        const args = stack.splice(stack.length - operand, operand);
        const callee = pop();
        if (!isFunction(callee)) throw new RuntimeError(`cannot call a ${typeName(callee)}`, line);
        if (callee.builtin) {
          stack.push(callee.fn(args, line));
          break;
        }
        if (args.length !== callee.arity) {
          throw new RuntimeError(`${callee.name} takes ${callee.arity} argument(s) and got ${args.length}`, line);
        }
        frames.push({ code, lines, pointer, environment });
        const scope = new Environment(callee.closure || globals);
        callee.params.forEach((param, index) => scope.define(param, args[index]));
        environment = scope;
        code = callee.code;
        lines = callee.lines;
        pointer = 0;
        break;
      }
      case "RETURN": {
        const value = pop();
        const frame = frames.pop();
        if (!frame) {
          stack.push(value);
          pointer = code.length;
          break;
        }
        code = frame.code;
        lines = frame.lines;
        pointer = frame.pointer;
        environment = frame.environment;
        stack.push(value);
        break;
      }
      case "PRINT":
        output.push(formatValue(pop()));
        break;
      case "BUILD_LIST": {
        const items = stack.splice(stack.length - operand, operand);
        stack.push(items);
        break;
      }
      case "BUILD_MAP": {
        const entries = stack.splice(stack.length - operand * 2, operand * 2);
        const map = new Map();
        for (let index = 0; index < entries.length; index += 2) map.set(entries[index], entries[index + 1]);
        stack.push(map);
        break;
      }
      case "INDEX_GET": {
        const index = pop();
        const object = pop();
        if (isList(object)) {
          if (!isNumber(index) || !Number.isInteger(index)) throw new RuntimeError("a list needs a whole number index", line);
          if (index < 0 || index >= object.length) throw new RuntimeError(`index ${index} is outside a list of ${object.length}`, line);
          stack.push(object[index]);
        } else if (isMap(object)) {
          stack.push(object.has(index) ? object.get(index) : null);
        } else if (isString(object)) {
          if (!isNumber(index) || !Number.isInteger(index)) throw new RuntimeError("a string needs a whole number index", line);
          if (index < 0 || index >= object.length) throw new RuntimeError(`index ${index} is outside a string of ${object.length}`, line);
          stack.push(object[index]);
        } else {
          throw new RuntimeError(`cannot index a ${typeName(object)}`, line);
        }
        break;
      }
      case "INDEX_SET": {
        const value = pop();
        const index = pop();
        const object = pop();
        if (isList(object)) {
          if (!isNumber(index) || !Number.isInteger(index)) throw new RuntimeError("a list needs a whole number index", line);
          if (index < 0 || index >= object.length) throw new RuntimeError(`index ${index} is outside a list of ${object.length}`, line);
          object[index] = value;
        } else if (isMap(object)) {
          object.set(index, value);
        } else {
          throw new RuntimeError(`cannot assign into a ${typeName(object)}`, line);
        }
        stack.push(value);
        break;
      }
      case "GET_FIELD": {
        const object = pop();
        if (!isMap(object)) throw new RuntimeError(`cannot read .${constants[operand]} from a ${typeName(object)}`, line);
        stack.push(object.has(constants[operand]) ? object.get(constants[operand]) : null);
        break;
      }
      case "SET_FIELD": {
        const value = pop();
        const object = pop();
        if (!isMap(object)) throw new RuntimeError(`cannot set .${constants[operand]} on a ${typeName(object)}`, line);
        object.set(constants[operand], value);
        stack.push(value);
        break;
      }
      case "LEN": {
        const value = pop();
        if (isString(value) || isList(value)) stack.push(value.length);
        else if (isMap(value)) stack.push(value.size);
        else throw new RuntimeError(`cannot take the length of a ${typeName(value)}`, line);
        break;
      }
      case "HALT":
        pointer = code.length;
        break;
      default:
        throw new RuntimeError(`unknown instruction ${op}`, line);
    }
  }

  return { output, stack };
}
