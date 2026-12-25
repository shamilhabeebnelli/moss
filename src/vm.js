import { Heap } from "./heap.js";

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
const isBytes = (value) => value instanceof Uint8Array;

const typeName = (value) => {
  if (value === null || value === undefined) return "nil";
  if (isNumber(value)) return "number";
  if (isString(value)) return "string";
  if (typeof value === "boolean") return "boolean";
  if (isBytes(value)) return "bytes";
  if (isList(value)) return "list";
  if (isMap(value)) return "map";
  if (isFunction(value)) return "function";
  return "unknown";
};

const nilValue = () => null;

export const formatValue = (value) => {
  if (value === null || value === undefined) return "nil";
  if (isNumber(value)) return Number.isInteger(value) ? String(value) : String(Math.round(value * 1e10) / 1e10);
  if (isString(value)) return value;
  if (typeof value === "boolean") return value ? "true" : "false";
  if (isBytes(value)) return `<bytes ${value.length}>`;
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
  if (isBytes(left) && isBytes(right)) {
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (left[index] !== right[index]) return false;
    }
    return true;
  }
  if (isNumber(left) && isNumber(right)) return left === right;
  if (isString(left) && isString(right)) return left === right;
  if (typeof left === "boolean" || typeof right === "boolean") return left === right;
  if (left === null || left === undefined) return right === null || right === undefined;
  return left === right;
};

const deepEqual = (left, right) => {
  if (isList(left) && isList(right)) {
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (!deepEqual(left[index], right[index])) return false;
    }
    return true;
  }
  if (isMap(left) && isMap(right)) {
    if (left.size !== right.size) return false;
    for (const [key, value] of left) {
      if (!right.has(key) || !deepEqual(value, right.get(key))) return false;
    }
    return true;
  }
  return equal(left, right);
};

const toJs = (value) => {
  if (value === null || value === undefined) return null;
  if (isBytes(value)) throw new Error("json cannot carry bytes: encode them with base64_encode first");
  if (isList(value)) return value.map(toJs);
  if (isMap(value)) {
    const object = {};
    for (const [key, item] of value) object[String(key)] = toJs(item);
    return object;
  }
  return value;
};

const fromJs = (value) => {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map(fromJs);
  if (typeof value === "object") {
    const map = new Map();
    for (const [key, item] of Object.entries(value)) map.set(key, fromJs(item));
    return map;
  }
  return value;
};

export function createBuiltins(output, host = null, controls = null) {
  const builtins = new Map();
  const heap = controls ? controls.heap : null;
  const httpCall = controls && controls.http ? controls.http : null;
  const envCall = controls && controls.env ? controls.env : null;
  const tests = controls && controls.tests ? controls.tests : null;
  const define = (name, arity, fn) => {
    const call = heap ? (args, line) => heap.track(fn(args, line)) : fn;
    builtins.set(name, { __mossFunction: true, builtin: true, name, arity, fn: call });
  };

  define("len", 1, (args, line) => {
    const value = args[0];
    if (isString(value) || isList(value) || isBytes(value)) return value.length;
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
  const asResult = (work) => {
    try {
      const answer = work();
      const headers = new Map(Object.entries(answer.headers || {}));
      return new Map([
        ["ok", true],
        ["value", new Map([["status", answer.status], ["body", answer.body], ["headers", headers]])],
      ]);
    } catch (error) {
      return new Map([["ok", false], ["error", error.message]]);
    }
  };


  const asBytesResult = (work) => {
    try {
      const answer = work();
      const headers = new Map(Object.entries(answer.headers || {}));
      return new Map([
        ["ok", true],
        ["value", new Map([["status", answer.status], ["body", answer.bytes], ["headers", headers]])],
      ]);
    } catch (error) {
      return new Map([["ok", false], ["error", error.message]]);
    }
  };

  const headerObject = (headers) => {
    if (headers === null || headers === undefined) return {};
    if (!isMap(headers)) throw new RuntimeError("http headers must be a map", 0);
    const object = {};
    for (const [key, value] of headers) object[String(key)] = formatValue(value);
    return object;
  };

  const needsHttp = (line) => {
    if (!httpCall) throw new RuntimeError("http needs the command line: run node bin/moss.js yourfile.moss", line);
    return httpCall;
  };

  define("http_get", 2, (args, line) => asResult(() => needsHttp(line)({ method: "GET", url: String(args[0]), headers: headerObject(args[1]) })));
  define("http_post", 3, (args, line) => asResult(() => needsHttp(line)({ method: "POST", url: String(args[0]), body: formatValue(args[1]), headers: headerObject(args[2]) })));


  const bytesOf = (value, line, what) => {
    if (!isBytes(value)) throw new RuntimeError(`${what} needs bytes and is given a ${typeName(value)}`, line);
    return value;
  };

  define("bytes_from_codes", 1, (args, line) => {
    if (!isList(args[0])) throw new RuntimeError("bytes_from_codes() needs a list of numbers", line);
    const bytes = new Uint8Array(args[0].length);
    args[0].forEach((code, index) => {
      if (!isNumber(code) || !Number.isInteger(code) || code < 0 || code > 255) {
        throw new RuntimeError(`bytes_from_codes() needs whole numbers from 0 to 255, and item ${index + 1} is ${formatValue(code)}`, line);
      }
      bytes[index] = code;
    });
    return bytes;
  });

  define("bytes_codes", 1, (args, line) => [...bytesOf(args[0], line, "bytes_codes()")]);

  define("bytes_len", 1, (args, line) => bytesOf(args[0], line, "bytes_len()").length);

  define("bytes_slice", 3, (args, line) => {
    const bytes = bytesOf(args[0], line, "bytes_slice()");
    const start = args[1];
    const end = args[2];
    if (!isNumber(start) || !isNumber(end)) throw new RuntimeError("bytes_slice() needs numbers for start and end", line);
    return bytes.slice(start, end);
  });

  define("bytes_join", 1, (args, line) => {
    if (!isList(args[0])) throw new RuntimeError("bytes_join() needs a list of bytes", line);
    let total = 0;
    for (const part of args[0]) total += bytesOf(part, line, "bytes_join()").length;
    const joined = new Uint8Array(total);
    let offset = 0;
    for (const part of args[0]) {
      joined.set(part, offset);
      offset += part.length;
    }
    return joined;
  });

  define("bytes_from_text", 1, (args, line) => {
    if (!isString(args[0])) throw new RuntimeError(`bytes_from_text() needs a string and is given a ${typeName(args[0])}`, line);
    return new Uint8Array(Buffer.from(args[0], "utf8"));
  });

  define("bytes_text", 1, (args, line) => {
    const bytes = bytesOf(args[0], line, "bytes_text()");
    const text = Buffer.from(bytes).toString("utf8");
    if (Buffer.from(text, "utf8").length !== bytes.length) {
      return new Map([["ok", false], ["error", "bytes_text() was given bytes that are not utf-8"]]);
    }
    return new Map([["ok", true], ["value", text]]);
  });

  define("base64_encode", 1, (args, line) => Buffer.from(bytesOf(args[0], line, "base64_encode()")).toString("base64"));

  define("base64_decode", 1, (args, line) => {
    if (!isString(args[0])) return new Map([["ok", false], ["error", `base64_decode() needs a string and is given a ${typeName(args[0])}`]]);
    const text = args[0].replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) {
      return new Map([["ok", false], ["error", "base64_decode() was given something that is not base64"]]);
    }
    return new Map([["ok", true], ["value", new Uint8Array(Buffer.from(text, "base64"))]]);
  });

  define("http_get_bytes", 2, (args, line) => asBytesResult(() => needsHttp(line)({ method: "GET", url: String(args[0]), headers: headerObject(args[1]), binary: true })));

  define("http_post_bytes", 3, (args, line) => asBytesResult(() => needsHttp(line)({ method: "POST", url: String(args[0]), bodyBytes: Buffer.from(bytesOf(args[2], line, "http_post_bytes()")).toString("base64"), headers: headerObject(args[1]), binary: true })));

  define("http_post_bytes_for", 4, (args, line) => asBytesResult(() => {
    const budget = args[3];
    if (!isNumber(budget) || budget < 1000) throw new RuntimeError("http_post_bytes_for() needs a time limit in milliseconds, at least 1000", line);
    return needsHttp(line)({ method: "POST", url: String(args[0]), bodyBytes: Buffer.from(bytesOf(args[2], line, "http_post_bytes_for()")).toString("base64"), headers: headerObject(args[1]), binary: true, timeout: budget });
  }));

  define("http_get_bytes_for", 3, (args, line) => asBytesResult(() => {
    const budget = args[2];
    if (!isNumber(budget) || budget < 1000) throw new RuntimeError("http_get_bytes_for() needs a time limit in milliseconds, at least 1000", line);
    return needsHttp(line)({ method: "GET", url: String(args[0]), headers: headerObject(args[1]), binary: true, timeout: budget });
  }));

  define("env", 1, (args, line) => {
    const name = String(args[0]);
    if (!envCall) throw new RuntimeError("env() needs the command line: run node bin/moss.js yourfile.moss", line);
    const value = envCall(name);
    return value === undefined ? null : value;
  });

  define("parse_json", 1, (args, line) => {
    if (!isString(args[0])) return new Map([["ok", false], ["error", `cannot read a ${typeName(args[0])} as json`]]);
    try {
      return new Map([["ok", true], ["value", fromJs(JSON.parse(args[0]))]]);
    } catch (error) {
      return new Map([["ok", false], ["error", `not json: ${error.message}`]]);
    }
  });

  const asFileResult = (work) => {
    try {
      return new Map([["ok", true], ["value", work()]]);
    } catch (error) {
      return new Map([["ok", false], ["error", error.message]]);
    }
  };

  const filePath = (name, value, line) => {
    if (!isString(value)) throw new RuntimeError(`${name}() needs a path in quotes`, line);
    return value;
  };

  const fileHook = (name, hook, line) => {
    if (!controls?.[hook]) throw new RuntimeError(`${name}() needs a host with file access`, line);
    return controls[hook];
  };

  define("read_file", 1, (args, line) => asFileResult(() =>
    fileHook("read_file", "readFile", line)(filePath("read_file", args[0], line))));

  define("write_file", 2, (args, line) => asFileResult(() => {
    fileHook("write_file", "writeFile", line)(filePath("write_file", args[0], line), String(args[1]));
    return null;
  }));

  define("append_file", 2, (args, line) => asFileResult(() => {
    fileHook("append_file", "appendFile", line)(filePath("append_file", args[0], line), String(args[1]));
    return null;
  }));

  const asBytesResult2 = (work) => {
    try {
      return new Map([["ok", true], ["value", work()]]);
    } catch (error) {
      return new Map([["ok", false], ["error", error.message]]);
    }
  };

  const compressHook = (name, hook, line) => {
    if (!controls?.[hook]) throw new RuntimeError(`${name}() needs a host with compression: run node bin/moss.js yourfile.moss`, line);
    return controls[hook];
  };

  define("inflate", 1, (args, line) => asBytesResult2(() =>
    compressHook("inflate", "inflate", line)(bytesOf(args[0], line, "inflate()"))));

  define("deflate", 1, (args, line) => asBytesResult2(() =>
    compressHook("deflate", "deflate", line)(bytesOf(args[0], line, "deflate()"))));

  define("deflate_raw", 1, (args, line) => asBytesResult2(() =>
    compressHook("deflate_raw", "deflateRaw", line)(bytesOf(args[0], line, "deflate_raw()"))));

  define("read_bytes", 1, (args, line) => asFileResult(() =>
    fileHook("read_bytes", "readBytes", line)(filePath("read_bytes", args[0], line))));

  define("write_bytes", 2, (args, line) => asFileResult(() => {
    fileHook("write_bytes", "writeBytes", line)(filePath("write_bytes", args[0], line), bytesOf(args[1], line, "write_bytes()"));
    return null;
  }));

  define("append_bytes", 2, (args, line) => asFileResult(() => {
    fileHook("append_bytes", "appendBytes", line)(filePath("append_bytes", args[0], line), bytesOf(args[1], line, "append_bytes()"));
    return null;
  }));

  define("list_dir", 1, (args, line) => asFileResult(() =>
    fileHook("list_dir", "listDir", line)(filePath("list_dir", args[0], line))));

  define("make_dir", 1, (args, line) => asFileResult(() => {
    fileHook("make_dir", "makeDir", line)(filePath("make_dir", args[0], line));
    return null;
  }));

  define("remove_file", 1, (args, line) => asFileResult(() => {
    fileHook("remove_file", "removeFile", line)(filePath("remove_file", args[0], line));
    return null;
  }));

  define("rename_file", 2, (args, line) => asFileResult(() => {
    fileHook("rename_file", "renameFile", line)(filePath("rename_file", args[0], line), filePath("rename_file", args[1], line));
    return null;
  }));

  define("file_size", 1, (args, line) => asFileResult(() =>
    fileHook("file_size", "fileSize", line)(filePath("file_size", args[0], line))));

  define("args", 0, () => [...(controls?.argv || [])]);

  define("run", 2, (args, line) => {
    const command = args[0];
    if (!isList(command)) throw new RuntimeError("run() needs a list of words to run", line);
    for (const word of command) {
      if (!isString(word)) throw new RuntimeError("run() needs every word to be a string", line);
    }
    if (command.length === 0) throw new RuntimeError("run() needs a program to run", line);
    const budget = args[1];
    if (!isNumber(budget) || budget < 0) throw new RuntimeError("run() needs a time limit in milliseconds", line);
    return asFileResult(() => {
      const answer = fileHook("run", "runProgram", line)(command, budget);
      return new Map([
        ["status", answer.status],
        ["timed_out", answer.timedOut],
        ["stdout", answer.stdout],
        ["stderr", answer.stderr],
      ]);
    });
  });
  define("sleep", 1, (args, line) => {
    const milliseconds = args[0];
    if (!isNumber(milliseconds) || milliseconds < 0) throw new RuntimeError("sleep() needs a number of milliseconds", line);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
    return null;
  });

  define("parse_number", 1, (args, line) => {
    const value = args[0];
    if (isNumber(value)) return new Map([["ok", true], ["value", value]]);
    if (!isString(value)) return new Map([["ok", false], ["error", `cannot read a ${typeName(value)} as a number`]]);
    const text = value.trim();
    if (text.length === 0) return new Map([["ok", false], ["error", "there is no number here"]]);
    const parsed = Number(text);
    if (Number.isNaN(parsed)) return new Map([["ok", false], ["error", `${JSON.stringify(value)} is not a number`]]);
    return new Map([["ok", true], ["value", parsed]]);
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

  define("json_parse", 1, (args, line) => {
    const [text] = args;
    if (!isString(text)) throw new RuntimeError("json_parse() needs a string", line);
    try {
      return fromJs(JSON.parse(text));
    } catch (error) {
      throw new RuntimeError(`json_parse() could not read that: ${error.message}`, line);
    }
  });

  define("json_stringify", 1, (args) => JSON.stringify(toJs(args[0])));

  define("abs", 1, (args, line) => {
    if (!isNumber(args[0])) throw new RuntimeError("abs() needs a number", line);
    return Math.abs(args[0]);
  });
  define("floor", 1, (args, line) => {
    if (!isNumber(args[0])) throw new RuntimeError("floor() needs a number", line);
    return Math.floor(args[0]);
  });
  define("ceil", 1, (args, line) => {
    if (!isNumber(args[0])) throw new RuntimeError("ceil() needs a number", line);
    return Math.ceil(args[0]);
  });
  define("round", 1, (args, line) => {
    if (!isNumber(args[0])) throw new RuntimeError("round() needs a number", line);
    return Math.round(args[0]);
  });
  define("sqrt", 1, (args, line) => {
    if (!isNumber(args[0]) || args[0] < 0) throw new RuntimeError("sqrt() needs a number that is not negative", line);
    return Math.sqrt(args[0]);
  });
  define("min", 2, (args, line) => {
    if (!isNumber(args[0]) || !isNumber(args[1])) throw new RuntimeError("min() needs two numbers", line);
    return Math.min(args[0], args[1]);
  });
  define("max", 2, (args, line) => {
    if (!isNumber(args[0]) || !isNumber(args[1])) throw new RuntimeError("max() needs two numbers", line);
    return Math.max(args[0], args[1]);
  });

  define("trim", 1, (args, line) => {
    if (!isString(args[0])) throw new RuntimeError("trim() needs a string", line);
    return args[0].trim();
  });
  define("contains", 2, (args, line) => {
    const [text, part] = args;
    if (!isString(text) || !isString(part)) throw new RuntimeError("contains() needs two strings", line);
    return text.includes(part);
  });
  define("replace", 3, (args, line) => {
    const [text, from, to] = args;
    if (!isString(text) || !isString(from) || !isString(to)) throw new RuntimeError("replace() needs three strings", line);
    return text.split(from).join(to);
  });
  define("slice", 3, (args, line) => {
    const [value, start, end] = args;
    if (!isNumber(start) || !isNumber(end)) throw new RuntimeError("slice() needs numbers for start and end", line);
    if (isBytes(value)) return value.slice(start, end);
    if (isString(value) || isList(value)) return value.slice(start, end);
    throw new RuntimeError(`slice() cannot cut a ${typeName(value)}`, line);
  });
  define("sort", 1, (args, line) => {
    const [list] = args;
    if (!isList(list)) throw new RuntimeError("sort() needs a list", line);
    return list.slice().sort((left, right) => {
      if (isNumber(left) && isNumber(right)) return left - right;
      return formatValue(left) < formatValue(right) ? -1 : formatValue(left) > formatValue(right) ? 1 : 0;
    });
  });
  define("reverse", 1, (args, line) => {
    const [list] = args;
    if (!isList(list)) throw new RuntimeError("reverse() needs a list", line);
    return list.slice().reverse();
  });
  define("sum", 1, (args, line) => {
    const [list] = args;
    if (!isList(list)) throw new RuntimeError("sum() needs a list", line);
    return list.reduce((total, item) => {
      if (!isNumber(item)) throw new RuntimeError("sum() needs a list of numbers", line);
      return total + item;
    }, 0);
  });

  define("text", 1, (args) => new Map([["status", 200], ["body", formatValue(args[0])], ["type", "text/plain; charset=utf-8"]]));
  define("html", 1, (args) => new Map([["status", 200], ["body", formatValue(args[0])], ["type", "text/html; charset=utf-8"]]));
  define("json", 1, (args) => new Map([["status", 200], ["body", JSON.stringify(toJs(args[0]))], ["type", "application/json"]]));
  define("redirect", 1, (args) => new Map([["status", 302], ["body", ""], ["type", "text/plain"], ["location", formatValue(args[0])]]));
  define("status", 2, (args, line) => {
    const [code, response] = args;
    if (!isNumber(code)) throw new RuntimeError("status() needs a number and a response", line);
    if (!isMap(response)) throw new RuntimeError("status() needs a number and a response", line);
    const copy = new Map(response);
    copy.set("status", code);
    return copy;
  });
  define("query", 3, (args, line) => {
    const [request, name, fallback] = args;
    if (!isMap(request)) throw new RuntimeError("query() needs a request", line);
    const values = request.get("query");
    if (isMap(values) && values.has(name)) return values.get(name);
    return fallback;
  });

  define("clock", 0, () => Date.now() / 1000);
  define("test", 2, (args, line) => {
    if (!tests) throw new RuntimeError("test() only runs under moss test", line);
    if (!isString(args[0])) throw new RuntimeError("test() needs a name in quotes", line);
    if (!args[1] || !args[1].__mossFunction) throw new RuntimeError("test() needs a function to run", line);
    tests.register(args[0], args[1], line);
    return null;
  });
  define("assert_equal", 2, (args, line) => {
    if (!tests) throw new RuntimeError("assert_equal() only runs under moss test", line);
    if (!deepEqual(args[0], args[1])) {
      throw new RuntimeError(`expected ${formatValue(args[1])}, got ${formatValue(args[0])}`, line);
    }
    return null;
  });
  define("assert_true", 1, (args, line) => {
    if (!tests) throw new RuntimeError("assert_true() only runs under moss test", line);
    if (!args[0]) throw new RuntimeError(`expected a true value, got ${formatValue(args[0])}`, line);
    return null;
  });

  define("ok", 1, (args) => new Map([["ok", true], ["value", args[0]]]));
  define("err", 1, (args, line) => {
    if (!isString(args[0])) throw new RuntimeError("err() needs a message string", line);
    return new Map([["ok", false], ["error", args[0]]]);
  });
  define("is_ok", 1, (args, line) => {
    if (!isMap(args[0])) throw new RuntimeError("is_ok() needs a result", line);
    return args[0].get("ok") === true;
  });
  define("is_err", 1, (args, line) => {
    if (!isMap(args[0])) throw new RuntimeError("is_err() needs a result", line);
    return args[0].get("ok") === false;
  });
  define("unwrap", 1, (args, line) => {
    const [result] = args;
    if (!isMap(result) || !result.has("ok")) throw new RuntimeError("unwrap() needs a result", line);
    if (result.get("ok") !== true) {
      throw new RuntimeError(`unwrap() on an error: ${formatValue(result.get("error"))}`, line);
    }
    return result.get("value");
  });
  define("unwrap_or", 2, (args, line) => {
    const [result, fallback] = args;
    if (!isMap(result) || !result.has("ok")) throw new RuntimeError("unwrap_or() needs a result", line);
    return result.get("ok") === true ? result.get("value") : fallback;
  });
  define("error_of", 1, (args, line) => {
    const [result] = args;
    if (!isMap(result) || !result.has("ok")) throw new RuntimeError("error_of() needs a result", line);
    return result.get("ok") === true ? nilValue() : result.get("error");
  });

  define("serve", 2, (args, line) => {
    const [port, handler] = args;
    if (!isNumber(port)) throw new RuntimeError("serve() needs a port number", line);
    if (!isFunction(handler)) throw new RuntimeError("serve() needs a handler function", line);
    if (!host) throw new RuntimeError("serve() needs the moss server: run node bin/moss.js --serve yourfile.moss", line);
    host.onServe(port, handler);
    if (controls) controls.heap.pin(handler);
    return null;
  });

  define("gc", 0, () => {
    if (!controls) return 0;
    return controls.heap.collect(controls.roots()).live;
  });

  define("heap_stats", 0, () => {
    const stats = controls ? controls.heap.stats() : { live: 0, freed: 0, collections: 0, allocated: 0 };
    return new Map([["live", stats.live], ["collections", stats.collections], ["allocated", stats.allocated]]);
  });

  return builtins;
}

export function run(bytecode, options = {}) {
  const output = options.output || [];
  const echo = options.onOutput || null;
  const maxSteps = options.maxSteps || 5_000_000;
  const onStep = options.onStep || null;
  let constants = bytecode.constants;
  let code = bytecode.code;
  let lines = bytecode.lines;
  const stack = [];
  const globals = new Environment();
  const heap = new Heap(options.heapThreshold || 4000);
  let environment = globals;
  let frames = [];
  const roots = () => {
    const out = [globals, environment, stack, constants];
    for (const frame of frames) out.push(frame.environment, frame.constants);
    return out;
  };
  const builtins = createBuiltins(output, options.host || null, { heap, roots, http: options.http || null, env: options.env || null, tests: options.tests || null, readFile: options.readFile || null, writeFile: options.writeFile || null, appendFile: options.appendFile || null, readBytes: options.readBytes || null, writeBytes: options.writeBytes || null, appendBytes: options.appendBytes || null, inflate: options.inflate || null, deflate: options.deflate || null, deflateRaw: options.deflateRaw || null, runProgram: options.runProgram || null, listDir: options.listDir || null, makeDir: options.makeDir || null, removeFile: options.removeFile || null, renameFile: options.renameFile || null, fileSize: options.fileSize || null, argv: options.argv || [] });
  for (const [name, fn] of builtins) globals.define(name, fn);

  let pointer = 0;
  let steps = 0;

  const pop = () => stack.pop();

  const lineAt = (at) => lines[at] || 0;

  while (pointer < code.length) {
    steps += 1;
    if (steps > maxSteps) throw new RuntimeError("the program ran too long and was stopped", lines[pointer] || 0);
    if (heap.count >= heap.threshold) heap.collect(roots());
    const instruction = code[pointer];
    const op = instruction[0];
    const operand = instruction[1];
    const line = lines[pointer] || 0;
    pointer += 1;
    if (onStep) onStep(line, op);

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
        environment = heap.track(new Environment(environment));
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
        if (fn.__mossFunction) {
          stack.push(fn);
          break;
        }
        stack.push(heap.track({ ...fn, __mossFunction: true, closure: environment }));
        break;
      }
      case "CALL": {
        const args = new Array(operand);
        for (let i = operand - 1; i >= 0; i -= 1) args[i] = stack.pop();
        const callee = pop();
        if (!isFunction(callee)) throw new RuntimeError(`cannot call a ${typeName(callee)}`, line);
        if (callee.builtin) {
          stack.push(callee.fn(args, line));
          break;
        }
        if (args.length !== callee.arity) {
          throw new RuntimeError(`${callee.name} takes ${callee.arity} argument(s) and got ${args.length}`, line);
        }
        frames.push({ code, lines, constants, pointer, environment });
        const scope = new Environment(callee.closure || globals);
        for (let i = 0; i < args.length; i += 1) scope.define(callee.params[i], args[i]);
        environment = scope;
        code = callee.code;
        lines = callee.lines;
        constants = callee.constants || constants;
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
        constants = frame.constants;
        pointer = frame.pointer;
        environment = frame.environment;
        stack.push(value);
        break;
      }
      case "TRY": {
        const value = stack[stack.length - 1];
        if (!isMap(value) || !value.has("ok")) {
          throw new RuntimeError("? needs a result value", line);
        }
        if (value.get("ok") !== true) {
          const frame = frames.pop();
          if (!frame) {
            stack.push(value);
            pointer = code.length;
            break;
          }
          code = frame.code;
          lines = frame.lines;
          constants = frame.constants;
          pointer = frame.pointer;
          environment = frame.environment;
          stack.pop();
          stack.push(value);
          break;
        }
        stack[stack.length - 1] = value.get("value");
        break;
      }
      case "PRINT": {
        const line = formatValue(stack.pop());
        output.push(line);
        if (echo) echo(line);
        break;
      }
        break;
      case "BUILD_LIST": {
        const items = stack.splice(stack.length - operand, operand);
        stack.push(heap.track(items));
        break;
      }
      case "BUILD_MAP": {
        const entries = stack.splice(stack.length - operand * 2, operand * 2);
        const map = new Map();
        for (let index = 0; index < entries.length; index += 2) map.set(entries[index], entries[index + 1]);
        stack.push(heap.track(map));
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

  return { output, stack, globals };
}

export function callFunction(fn, args, options = {}) {
  const code = [["CLOSURE", 0]];
  const constants = [fn];
  for (const arg of args) {
    code.push(["CONST", constants.length]);
    constants.push(arg);
  }
  code.push(["CALL", args.length], ["HALT"]);
  const result = run({ code, constants, lines: new Array(code.length).fill(0) }, options);
  return result.stack[result.stack.length - 1];
}

export function createGlobals(output, host = null) {
  const globals = new Environment();
  for (const [name, fn] of createBuiltins(output, host)) globals.define(name, fn);
  return globals;
}
