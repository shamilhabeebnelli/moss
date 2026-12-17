items = []
i = 0
while i < 200000:
    items.append(i * i)
    i += 1
total = 0
for item in items:
    total += item
print(total)
