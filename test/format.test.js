import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse } from "../src/parser.js";
import { format } from "../src/format.js";

const roots = ["examples", "lib", "test/programs", "grammars", "selfhost"];

const strip = (node) => {
  if (Array.isArray(node)) return node.map(strip);
  if (node && typeof node === "object") {
    const copy = {};
    for (const [key, value] of Object.entries(node)) {
      if (key === "line") continue;
      copy[key] = strip(value);
    }
    return copy;
  }
  return node;
};
const skip = new Set();

function mossFiles(directory) {
  const found = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) found.push(...mossFiles(path));
    else if (path.endsWith(".moss")) found.push(path);
  }
  return found;
}

const files = roots.filter((root) => {
  try {
    return statSync(root).isDirectory();
  } catch {
    return false;
  }
}).flatMap((root) => mossFiles(root)).filter((path) => !skip.has(path));

test("there is something to format", () => {
  assert.ok(files.length > 0);
});

for (const file of files) {
  test(`formatting ${file} keeps the same program`, () => {
    const source = readFileSync(file, "utf8");
    const formatted = format(source);
    assert.deepEqual(strip(parse(formatted)), strip(parse(source)));
  });

  test(`formatting ${file} twice changes nothing`, () => {
    const once = format(readFileSync(file, "utf8"));
    assert.equal(format(once), once);
  });
}

test("a messy program comes out tidy", () => {
  const source = `module   demo;
let  a:list<number> = [ 1,2 ,  3 ] ;
fn  add(x:number,y:number)->number{
return x+y;
}
if(a[0]==1){print "yes";}else{print "no";}
let m = { name : "moss" ,  "two words" : 2 } ;
print add(1,2) * (3 + 4) ;
let r = parse_number("4")? ;
`;
  const expected = `module demo;

let a: list<number> = [1, 2, 3];

fn add(x: number, y: number) -> number {
  return x + y;
}

if (a[0] == 1) {
  print "yes";
} else {
  print "no";
}

let m = { name: "moss", "two words": 2 };

print add(1, 2) * (3 + 4);

let r = parse_number("4")?;
`;
  assert.equal(format(source), expected);
});

test("operator precedence is preserved with parentheses only where needed", () => {
  const cases = [
    ["print 1 + 2 * 3;", "print 1 + 2 * 3;"],
    ["print (1 + 2) * 3;", "print (1 + 2) * 3;"],
    ["print 1 - (2 - 3);", "print 1 - (2 - 3);"],
    ["print 1 - 2 - 3;", "print 1 - 2 - 3;"],
    ["print !(a and b);", "print !(a and b);"],
    ["print not a and b;", "print not a and b;"],
    ["print -a.b[0]?;", "print -a.b[0]?;"],
    ["print (a or b) and c;", "print (a or b) and c;"],
  ];
  for (const [source, expected] of cases) {
    assert.equal(format(source), `${expected}\n`);
  }
});

test("an empty file formats to an empty string", () => {
  assert.equal(format(""), "");
});

test("else if chains stay on one line per branch", () => {
  const source = `if (a) { print 1; } else if (b) { print 2; } else { print 3; }`;
  assert.equal(format(source), `if (a) {
  print 1;
} else if (b) {
  print 2;
} else {
  print 3;
}
`);
});

test("keyword map keys stay quoted after formatting", () => {
  const original = 'let powers={"or":1,"and":2,"let":3};';
  const formatted = format(original);
  assert.deepEqual(strip(parse(formatted)), strip(parse(original)));
  assert.match(formatted, /"or": 1, "and": 2, "let": 3/);
  assert.equal(format(formatted), formatted);
});
