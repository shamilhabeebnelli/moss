const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn encode(data: &[u8]) -> String {
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for chunk in data.chunks(3) {
        let first = chunk[0] as u32;
        let second = chunk.get(1).copied().unwrap_or(0) as u32;
        let third = chunk.get(2).copied().unwrap_or(0) as u32;
        let joined = (first << 16) | (second << 8) | third;
        out.push(ALPHABET[((joined >> 18) & 63) as usize] as char);
        out.push(ALPHABET[((joined >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { ALPHABET[((joined >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { ALPHABET[(joined & 63) as usize] as char } else { '=' });
    }
    out
}

pub fn decode(text: &str) -> Option<Vec<u8>> {
    let cleaned: Vec<u8> = text.bytes().filter(|byte| !byte.is_ascii_whitespace()).collect();
    if cleaned.is_empty() {
        return Some(Vec::new());
    }
    if cleaned.len() % 4 != 0 {
        return None;
    }
    let mut out = Vec::with_capacity(cleaned.len() / 4 * 3);
    let chunks = cleaned.len() / 4;
    for (at, chunk) in cleaned.chunks(4).enumerate() {
        let last = at + 1 == chunks;
        let mut values = [0u32; 4];
        let mut padding = 0;
        for (index, byte) in chunk.iter().enumerate() {
            if *byte == b'=' {
                if !last || index < 2 {
                    return None;
                }
                padding += 1;
                values[index] = 0;
                continue;
            }
            if padding > 0 {
                return None;
            }
            values[index] = match *byte {
                b'A'..=b'Z' => (byte - b'A') as u32,
                b'a'..=b'z' => (byte - b'a') as u32 + 26,
                b'0'..=b'9' => (byte - b'0') as u32 + 52,
                b'+' => 62,
                b'/' => 63,
                _ => return None,
            };
        }
        let joined = (values[0] << 18) | (values[1] << 12) | (values[2] << 6) | values[3];
        out.push(((joined >> 16) & 0xff) as u8);
        if padding < 2 {
            out.push(((joined >> 8) & 0xff) as u8);
        }
        if padding < 1 {
            out.push((joined & 0xff) as u8);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_the_same_base64_node_writes() {
        assert_eq!(encode(b""), "");
        assert_eq!(encode(b"f"), "Zg==");
        assert_eq!(encode(b"fo"), "Zm8=");
        assert_eq!(encode(b"foo"), "Zm9v");
        assert_eq!(encode(b"foobar"), "Zm9vYmFy");
        assert_eq!(encode(&[0, 255, 128, 1]), "AP+AAQ==");
    }

    #[test]
    fn reads_what_it_wrote() {
        for sample in [b"".to_vec(), b"f".to_vec(), b"foo".to_vec(), b"the quick brown fox".to_vec(), (0..=255).collect::<Vec<u8>>()] {
            let encoded = encode(&sample);
            assert_eq!(decode(&encoded), Some(sample));
        }
    }

    #[test]
    fn refuses_what_is_not_base64() {
        assert_eq!(decode("Zm9v!"), None);
        assert_eq!(decode("Zm9"), None);
        assert_eq!(decode("Z==="), None);
        assert_eq!(decode("=Zm9"), None);
        assert_eq!(decode("Zm9v YmFy"), Some(b"foobar".to_vec()));
    }
}
