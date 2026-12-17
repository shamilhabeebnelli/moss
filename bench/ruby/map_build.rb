table = {}
i = 0
while i < 100000
  table["k" + i.to_s] = i
  i += 1
end
total = 0
i = 0
while i < 100000
  total += table["k" + i.to_s]
  i += 1
end
puts total
