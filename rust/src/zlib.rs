struct Bits<'a> {
    data: &'a [u8],
    at: usize,
    bit: u32,
}

impl<'a> Bits<'a> {
    fn new(data: &'a [u8]) -> Bits<'a> {
        Bits { data, at: 0, bit: 0 }
    }

    fn take(&mut self, count: u32) -> Result<u32, String> {
        let mut value = 0u32;
        for index in 0..count {
            let byte = *self.data.get(self.at).ok_or_else(|| "the compressed data ended early".to_string())?;
            let bit = (byte >> self.bit) & 1;
            value |= (bit as u32) << index;
            self.bit += 1;
            if self.bit == 8 {
                self.bit = 0;
                self.at += 1;
            }
        }
        Ok(value)
    }

    fn align(&mut self) {
        if self.bit > 0 {
            self.bit = 0;
            self.at += 1;
        }
    }

    fn bytes(&mut self, count: usize) -> Result<Vec<u8>, String> {
        if self.at + count > self.data.len() {
            return Err("the compressed data ended early".to_string());
        }
        let out = self.data[self.at..self.at + count].to_vec();
        self.at += count;
        Ok(out)
    }
}

struct Huffman {
    counts: [u16; 16],
    symbols: Vec<u16>,
}

impl Huffman {
    fn new(lengths: &[u8]) -> Result<Huffman, String> {
        let mut counts = [0u16; 16];
        for length in lengths {
            if *length as usize > 15 {
                return Err("a code is longer than fifteen bits".to_string());
            }
            counts[*length as usize] += 1;
        }
        counts[0] = 0;
        let mut offsets = [0u16; 16];
        for index in 1..16 {
            offsets[index] = offsets[index - 1] + counts[index - 1];
        }
        let mut symbols = vec![0u16; lengths.len()];
        for (symbol, length) in lengths.iter().enumerate() {
            if *length != 0 {
                symbols[offsets[*length as usize] as usize] = symbol as u16;
                offsets[*length as usize] += 1;
            }
        }
        Ok(Huffman { counts, symbols })
    }

    fn decode(&self, bits: &mut Bits) -> Result<u16, String> {
        let mut code = 0i32;
        let mut first = 0i32;
        let mut index = 0i32;
        for length in 1..16 {
            code |= bits.take(1)? as i32;
            let count = self.counts[length] as i32;
            if code - first < count {
                return Ok(self.symbols[(index + code - first) as usize]);
            }
            index += count;
            first = (first + count) << 1;
            code <<= 1;
        }
        Err("a code is not in the table".to_string())
    }
}

const LENGTH_BASE: [u16; 29] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA: [u8; 29] = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DISTANCE_BASE: [u16; 30] = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DISTANCE_EXTRA: [u8; 30] = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

fn fixed_tables() -> (Huffman, Huffman) {
    let mut lengths = [0u8; 288];
    for (symbol, length) in lengths.iter_mut().enumerate() {
        *length = match symbol {
            0..=143 => 8,
            144..=255 => 9,
            256..=279 => 7,
            _ => 8,
        };
    }
    let literals = Huffman::new(&lengths).expect("fixed literal table");
    let distances = Huffman::new(&[5u8; 30]).expect("fixed distance table");
    (literals, distances)
}

pub fn inflate(data: &[u8]) -> Result<Vec<u8>, String> {
    if data.len() >= 2 {
        let cmf = data[0];
        let flg = data[1];
        let method = cmf & 0x0f;
        let window = (cmf >> 4) & 0x0f;
        if method == 8 && window <= 7 && (cmf as u16 * 256 + flg as u16) % 31 == 0 && (flg & 0x20) == 0 {
            return inflate_body(&data[2..]);
        }
    }
    inflate_body(data)
}

fn inflate_body(data: &[u8]) -> Result<Vec<u8>, String> {
    let mut bits = Bits::new(data);
    let mut out: Vec<u8> = Vec::new();
    loop {
        let final_block = bits.take(1)? == 1;
        let kind = bits.take(2)?;
        match kind {
            0 => {
                bits.align();
                let header = bits.bytes(4)?;
                let length = header[0] as usize | ((header[1] as usize) << 8);
                let check = header[2] as usize | ((header[3] as usize) << 8);
                if length != (!check & 0xffff) {
                    return Err("a stored block has the wrong length".to_string());
                }
                let body = bits.bytes(length)?;
                out.extend_from_slice(&body);
            }
            1 => {
                let (literals, distances) = fixed_tables();
                inflate_block(&mut bits, &literals, &distances, &mut out)?;
            }
            2 => {
                let (literals, distances) = dynamic_tables(&mut bits)?;
                inflate_block(&mut bits, &literals, &distances, &mut out)?;
            }
            _ => return Err("that block type does not exist".to_string()),
        }
        if final_block {
            break;
        }
    }
    Ok(out)
}

fn dynamic_tables(bits: &mut Bits) -> Result<(Huffman, Huffman), String> {
    let literal_count = bits.take(5)? as usize + 257;
    let distance_count = bits.take(5)? as usize + 1;
    let code_count = bits.take(4)? as usize + 4;
    let order = [16usize, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
    let mut code_lengths = [0u8; 19];
    for index in 0..code_count {
        code_lengths[order[index]] = bits.take(3)? as u8;
    }
    let codes = Huffman::new(&code_lengths)?;
    let mut lengths = Vec::with_capacity(literal_count + distance_count);
    while lengths.len() < literal_count + distance_count {
        let symbol = codes.decode(bits)?;
        match symbol {
            0..=15 => lengths.push(symbol as u8),
            16 => {
                let previous = *lengths.last().ok_or_else(|| "a repeat with nothing to repeat".to_string())?;
                let count = 3 + bits.take(2)? as usize;
                for _ in 0..count {
                    lengths.push(previous);
                }
            }
            17 => {
                let count = 3 + bits.take(3)? as usize;
                for _ in 0..count {
                    lengths.push(0);
                }
            }
            _ => {
                let count = 11 + bits.take(7)? as usize;
                for _ in 0..count {
                    lengths.push(0);
                }
            }
        }
    }
    if lengths.len() != literal_count + distance_count {
        return Err("the code lengths do not add up".to_string());
    }
    let literals = Huffman::new(&lengths[..literal_count])?;
    let distances = Huffman::new(&lengths[literal_count..])?;
    Ok((literals, distances))
}

fn inflate_block(bits: &mut Bits, literals: &Huffman, distances: &Huffman, out: &mut Vec<u8>) -> Result<(), String> {
    loop {
        let symbol = literals.decode(bits)?;
        match symbol {
            0..=255 => out.push(symbol as u8),
            256 => return Ok(()),
            257..=285 => {
                let index = (symbol - 257) as usize;
                let length = LENGTH_BASE[index] as usize + bits.take(LENGTH_EXTRA[index] as u32)? as usize;
                let distance_symbol = distances.decode(bits)? as usize;
                if distance_symbol >= DISTANCE_BASE.len() {
                    return Err("a distance is out of range".to_string());
                }
                let distance = DISTANCE_BASE[distance_symbol] as usize + bits.take(DISTANCE_EXTRA[distance_symbol] as u32)? as usize;
                if distance > out.len() {
                    return Err("a back reference points before the start".to_string());
                }
                let start = out.len() - distance;
                for offset in 0..length {
                    let byte = out[start + offset];
                    out.push(byte);
                }
            }
            _ => return Err("a literal symbol is out of range".to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_stored_block() {
        let data = [0x78, 0x01, 0x01, 0x03, 0x00, 0xfc, 0xff, b'a', b'b', b'c'];
        assert_eq!(inflate(&data).unwrap(), b"abc".to_vec());
    }

    #[test]
    fn refuses_rubbish() {
        assert!(inflate(&[0x78, 0x9c, 0xff, 0xff, 0xff]).is_err());
    }
}

struct Writer {
    out: Vec<u8>,
    bits: u32,
    count: u32,
}

impl Writer {
    fn new() -> Writer {
        Writer { out: Vec::new(), bits: 0, count: 0 }
    }

    fn push(&mut self, bit: u32) {
        self.bits |= bit << self.count;
        self.count += 1;
        if self.count == 8 {
            self.out.push(self.bits as u8);
            self.bits = 0;
            self.count = 0;
        }
    }

    fn bits_low_first(&mut self, value: u32, count: u32) {
        for index in 0..count {
            self.push((value >> index) & 1);
        }
    }

    fn code_high_first(&mut self, value: u32, count: u32) {
        for index in (0..count).rev() {
            self.push((value >> index) & 1);
        }
    }

    fn finish(mut self) -> Vec<u8> {
        if self.count > 0 {
            self.out.push(self.bits as u8);
        }
        self.out
    }
}

fn write_literal(writer: &mut Writer, symbol: u16) {
    let symbol = symbol as u32;
    match symbol {
        0..=143 => writer.code_high_first(symbol + 0x30, 8),
        144..=255 => writer.code_high_first(symbol - 144 + 0x190, 9),
        256..=279 => writer.code_high_first(symbol - 256, 7),
        _ => writer.code_high_first(symbol - 280 + 0xC0, 8),
    }
}

fn write_match(writer: &mut Writer, length: usize, distance: usize) {
    let mut length_index = LENGTH_BASE.len() - 1;
    for index in 0..LENGTH_BASE.len() {
        if (LENGTH_BASE[index] as usize) <= length {
            length_index = index;
        }
    }
    write_literal(writer, (257 + length_index) as u16);
    writer.bits_low_first((length - LENGTH_BASE[length_index] as usize) as u32, LENGTH_EXTRA[length_index] as u32);
    let mut distance_index = 0;
    for index in 0..DISTANCE_BASE.len() {
        if (DISTANCE_BASE[index] as usize) <= distance {
            distance_index = index;
        }
    }
    writer.code_high_first(distance_index as u32, 5);
    writer.bits_low_first((distance - DISTANCE_BASE[distance_index] as usize) as u32, DISTANCE_EXTRA[distance_index] as u32);
}

fn hash_at(data: &[u8], at: usize) -> usize {
    let one = data[at] as usize;
    let two = data[at + 1] as usize;
    let three = data[at + 2] as usize;
    ((one << 10) ^ (two << 5) ^ three) & 0x7fff
}

struct Chain {
    head: Vec<usize>,
    previous: Vec<usize>,
}

const CHAIN_DEPTH: usize = 24;

impl Chain {
    fn new() -> Chain {
        Chain { head: vec![usize::MAX; 0x8000], previous: Vec::new() }
    }

    fn insert(&mut self, data: &[u8], at: usize) {
        if at + 2 >= data.len() {
            return;
        }
        while self.previous.len() <= at {
            self.previous.push(usize::MAX);
        }
        let key = hash_at(data, at);
        self.previous[at] = self.head[key];
        self.head[key] = at;
    }

    fn best(&self, data: &[u8], at: usize) -> (usize, usize) {
        if at + 2 >= data.len() {
            return (0, 0);
        }
        let mut length = 0usize;
        let mut distance = 0usize;
        let mut candidate = self.head[hash_at(data, at)];
        let mut steps = 0usize;
        while candidate != usize::MAX && at > candidate && at - candidate <= 32768 && steps < CHAIN_DEPTH {
            let mut found = 0usize;
            while found < 258 && at + found < data.len() && data[candidate + found] == data[at + found] {
                found += 1;
            }
            if found > length {
                length = found;
                distance = at - candidate;
                if length >= 258 {
                    break;
                }
            }
            candidate = self.previous.get(candidate).copied().unwrap_or(usize::MAX);
            steps += 1;
        }
        if length >= 3 {
            (length, distance)
        } else {
            (0, 0)
        }
    }
}

fn deflate_body(data: &[u8]) -> Vec<u8> {
    let mut writer = Writer::new();
    writer.bits_low_first(1, 1);
    writer.bits_low_first(1, 2);
    let mut chain = Chain::new();
    let mut at = 0usize;
    while at < data.len() {
        let (length, distance) = chain.best(data, at);
        if length >= 3 {
            let mut take = length;
            if at + 1 < data.len() {
                let (next_length, _) = chain.best(data, at + 1);
                if next_length > length {
                    take = 0;
                }
            }
            if take >= 3 {
                write_match(&mut writer, take, distance);
                for offset in 0..take {
                    chain.insert(data, at + offset);
                }
                at += take;
                continue;
            }
        }
        write_literal(&mut writer, data[at] as u16);
        chain.insert(data, at);
        at += 1;
    }
    write_literal(&mut writer, 256);
    writer.finish()
}

fn adler32(data: &[u8]) -> u32 {
    let mut low = 1u32;
    let mut high = 0u32;
    for byte in data {
        low = (low + *byte as u32) % 65521;
        high = (high + low) % 65521;
    }
    (high << 16) | low
}

pub fn deflate(data: &[u8]) -> Vec<u8> {
    let mut out = vec![0x78, 0x01];
    out.extend_from_slice(&deflate_body(data));
    out.extend_from_slice(&adler32(data).to_be_bytes());
    out
}

pub fn deflate_raw(data: &[u8]) -> Vec<u8> {
    deflate_body(data)
}

#[cfg(test)]
mod more_tests {
    use super::*;

    #[test]
    fn what_it_writes_it_can_read() {
        for sample in [
            b"".to_vec(),
            b"a".to_vec(),
            b"hello hello hello hello".to_vec(),
            b"the quick brown fox jumps over the lazy dog, the quick brown fox".to_vec(),
            (0..=255u8).collect::<Vec<u8>>(),
            vec![b'x'; 5000],
        ] {
            assert_eq!(inflate(&deflate(&sample)).unwrap(), sample);
            assert_eq!(inflate(&deflate_raw(&sample)).unwrap(), sample);
        }
    }

    #[test]
    fn repeated_text_shrinks() {
        let sample = b"moss is a language with its own compiler and machine. ".repeat(40);
        let packed = deflate(&sample);
        assert!(packed.len() < sample.len() / 3, "{} bytes became {}", sample.len(), packed.len());
        assert_eq!(inflate(&packed).unwrap(), sample);
    }
}

