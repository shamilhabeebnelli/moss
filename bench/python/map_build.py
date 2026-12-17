table = {}
i = 0
while i < 100000:
    table["k" + str(i)] = i
    i += 1
total = 0
i = 0
while i < 100000:
    total += table["k" + str(i)]
    i += 1
print(total)
