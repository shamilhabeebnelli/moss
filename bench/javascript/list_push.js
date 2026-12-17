

const items = [];
let i = 0;
while (i < 200000) {
  items.push(i * i);
  i = i + 1;
}
let total = 0;
for (const item of items) total = total + item;
console.log(total);


