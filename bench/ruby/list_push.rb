items = []
i = 0
while i < 200000
  items << i * i
  i += 1
end
total = 0
items.each { |item| total += item }
puts total
