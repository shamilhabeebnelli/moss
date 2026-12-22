export const ANY = "any";
export const NIL = "nil";

const BASE = new Set(["number", "string", "boolean", "nil", "any", "bytes"]);

export function typeFromNode(node) {
  if (!node) return ANY;
  if (node.name === "fn") {
    const params = node.args.map(typeFromNode).join(", ");
    return `fn(${params}) -> ${typeFromNode(node.returns)}`;
  }
  if (node.name === "list" || node.name === "map" || node.name === "result") {
    const inner = node.args.length ? typeFromNode(node.args[0]) : ANY;
    return `${node.name}<${inner}>`;
  }
  if (!BASE.has(node.name)) return ANY;
  return node.name;
}

export function inner(type) {
  const match = /^(list|map|result)<(.+)>$/.exec(type || "");
  return match ? match[2] : ANY;
}

export function isResult(type) {
  return /^result<.+>$/.test(type || "");
}

export function isList(type) {
  return /^list<.+>$/.test(type || "");
}

export function isMap(type) {
  return /^map<.+>$/.test(type || "");
}

export function isFunction(type) {
  return typeof type === "string" && type.startsWith("fn(") && type.includes(") -> ");
}

const splitTop = (text) => {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const character of text) {
    if (character === "(" || character === "<") depth += 1;
    if (character === ")" || character === ">") depth -= 1;
    if (character === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += character;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
};

export function signature(type) {
  if (!type || !type.startsWith("fn(")) return null;
  let depth = 0;
  let end = -1;
  for (let index = 3; index < type.length; index += 1) {
    const character = type[index];
    if (character === "(") depth += 1;
    else if (character === ")") {
      if (depth === 0) {
        end = index;
        break;
      }
      depth -= 1;
    }
  }
  if (end < 0) return null;
  const paramsText = type.slice(3, end);
  const rest = type.slice(end + 1).trim();
  if (!rest.startsWith("->")) return null;
  return { params: paramsText.trim() ? splitTop(paramsText) : [], returns: rest.slice(2).trim() };
}

export function compatible(wanted, given) {
  if (wanted === ANY || given === ANY) return true;
  if (wanted === given) return true;
  if (wanted === "nil" || given === "nil") return false;
  if (isList(wanted) && isList(given)) return compatible(inner(wanted), inner(given));
  if (isMap(wanted) && isMap(given)) return compatible(inner(wanted), inner(given));
  if (isResult(wanted) && isResult(given)) return compatible(inner(wanted), inner(given));
  if (isFunction(wanted) && isFunction(given)) {
    const left = signature(wanted);
    const right = signature(given);
    if (!left || !right || left.params.length !== right.params.length) return false;
    for (let index = 0; index < left.params.length; index += 1) {
      if (!compatible(left.params[index], right.params[index])) return false;
    }
    return compatible(left.returns, right.returns);
  }
  return false;
}

export function join(left, right) {
  if (left === right) return left;
  if (left === ANY || right === ANY) return ANY;
  if (left === NIL) return right;
  if (right === NIL) return left;
  if (isList(left) && isList(right)) return `list<${join(inner(left), inner(right))}>`;
  if (isMap(left) && isMap(right)) return `map<${join(inner(left), inner(right))}>`;
  if (isResult(left) && isResult(right)) return `result<${join(inner(left), inner(right))}>`;
  return ANY;
}

export function describe(type) {
  return type === ANY ? "any value" : type;
}
