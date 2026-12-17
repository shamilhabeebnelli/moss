import { readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { existsSync } from "node:fs";
import { parse } from "./parser.js";
import { resolvePackageImport } from "./packages.js";

const projectRoot = (entryPath) => {
  let directory = dirname(resolve(entryPath));
  for (let depth = 0; depth < 20; depth += 1) {
    if (existsSync(resolve(directory, "moss.json"))) return directory;
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return dirname(resolve(entryPath));
};

export class ModuleError extends Error {
  constructor(message, line = 0) {
    super(line ? `${message} at line ${line}` : message);
    this.name = "ModuleError";
    this.line = line;
  }
}

const declaredName = (path, program) => {
  for (const statement of program.body) {
    if (statement.type === "Module") return statement.name;
  }
  return basename(path).replace(/\.moss$/, "");
};

const declarationOf = (statement) => (statement.type === "Export" ? statement.declaration : statement);

export function loadModules(entryPath, options = {}) {
  const read = options.readFile || ((path) => readFileSync(path, "utf8"));
  const modules = new Map();
  const usedFiles = new Set();
  const order = [];
  const visiting = new Set();

  const root = projectRoot(entryPath);

  const load = (path, from = null, line = 0) => {
    const absolute = path.startsWith("pkg:") ? resolvePackageImport(path, root) : resolve(path);
    if (visiting.has(absolute)) throw new ModuleError(`circular import of ${absolute}`, line);
    const existing = [...modules.values()].find((module) => module.path === absolute);
    if (existing) return existing;
    visiting.add(absolute);
    let source;
    try {
      source = read(absolute);
    } catch (error) {
      throw new ModuleError(`cannot read ${from ? `${from} ` : ""}${path}: ${error.message}`, line);
    }
    const program = parse(source);
    const name = declaredName(absolute, program);
    if (modules.has(name)) throw new ModuleError(`two modules are both called ${name}`, line);
    const module = { name, path: absolute, body: [], exports: new Map(), imports: [] };
    modules.set(name, module);

    const inline = (file, line) => {
      const target = resolve(file);
      const already = usedFiles.has(target);
      if (already) return;
      usedFiles.add(target);
      let text;
      try {
        text = read(target);
      } catch (error) {
        throw new ModuleError(`cannot read ${file}: ${error.message}`, line);
      }
      absorb(parse(text), dirname(target), target);
    };

    const absorb = (unit, directory, fromPath) => {
      for (const statement of unit.body) {
        if (statement.type === "Module") continue;
        if (statement.type === "Use") {
          inline(resolve(directory, statement.path), statement.line);
          continue;
        }
        if (statement.type === "Import") {
          const specifier = statement.path.startsWith("pkg:") ? statement.path : resolve(directory, statement.path);
          const dependency = load(specifier, fromPath, statement.line);
          module.imports.push({ alias: statement.alias || dependency.name, module: dependency });
          continue;
        }
        const declaration = declarationOf(statement);
        if (statement.type === "Export") {
          if (declaration.type === "Function") module.exports.set(declaration.name, { kind: "fn", arity: declaration.params.length });
          else module.exports.set(declaration.name, { kind: "let" });
        }
        module.body.push(declaration);
      }
    };

    usedFiles.add(absolute);
    absorb(program, dirname(absolute), absolute);
    visiting.delete(absolute);
    order.push(module);
    return module;
  };

  const entry = load(entryPath);
  return { entry, order, modules };
}

const walk = (node, visit) => {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit);
    return;
  }
  if (node.type) visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === "type" || key === "line") continue;
    if (value && typeof value === "object") walk(value, visit);
  }
};

export function checkMemberAccess(graph) {
  for (const module of graph.order) {
    const aliases = new Map(module.imports.map((imported) => [imported.alias, imported.module]));
    if (aliases.size === 0) continue;
    for (const statement of module.body) {
      walk(statement, (node) => {
        if (node.type !== "Member" || node.object.type !== "Name") return;
        const target = aliases.get(node.object.name);
        if (!target) return;
        if (!target.exports.has(node.name)) {
          throw new ModuleError(`${target.name} has no export called ${node.name}`, node.line);
        }
      });
    }
  }
  return graph;
}

export function checkImports(graph) {
  for (const module of graph.order) {
    for (const imported of module.imports) {
      const available = imported.module.exports;
      if (available.size === 0) {
        throw new ModuleError(`module ${imported.module.name} exports nothing, so ${imported.alias} would be empty`);
      }
    }
  }
  return graph;
}
