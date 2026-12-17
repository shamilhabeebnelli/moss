



const table = new Map();
let i = 0;
while (i < 100000) {
  table.set("k" + String(i), i);
  i = i + 1;
}
let total = 0;
i = 0;
while (i < 100000) {
  total = total + table.get("k" + String(i));
  i = i + 1;
}
console.log(total);
