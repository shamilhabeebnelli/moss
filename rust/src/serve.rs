use std::io::{BufReader, Read, Write};
use std::net::TcpStream;

pub struct Request {
    pub method: String,
    pub path: String,
    pub query: Vec<(String, String)>,
    pub headers: Vec<(String, String)>,
    pub body: String,
}

fn read_line(reader: &mut BufReader<TcpStream>) -> Result<String, String> {
    let mut line = Vec::new();
    let mut byte = [0u8; 1];
    loop {
        match reader.read(&mut byte) {
            Ok(0) => return Err("the connection closed before the request was complete".to_string()),
            Ok(_) => {
                if byte[0] == b'\n' {
                    if line.last() == Some(&b'\r') {
                        line.pop();
                    }
                    return Ok(String::from_utf8_lossy(&line).to_string());
                }
                line.push(byte[0]);
                if line.len() > 64 * 1024 {
                    return Err("a request line or header is too long".to_string());
                }
            }
            Err(error) => return Err(format!("read failed: {error}")),
        }
    }
}

fn decode_percent(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut at = 0usize;
    while at < bytes.len() {
        if bytes[at] == b'%' && at + 2 < bytes.len() {
            let pair = std::str::from_utf8(&bytes[at + 1..at + 3]).unwrap_or("");
            match u8::from_str_radix(pair, 16) {
                Ok(value) => {
                    out.push(value);
                    at += 3;
                    continue;
                }
                Err(_) => {}
            }
        }
        if bytes[at] == b'+' {
            out.push(b' ');
        } else {
            out.push(bytes[at]);
        }
        at += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn split_query(text: &str) -> Vec<(String, String)> {
    let mut pairs = Vec::new();
    for piece in text.split('&') {
        if piece.is_empty() {
            continue;
        }
        match piece.split_once('=') {
            Some((name, value)) => pairs.push((decode_percent(name), decode_percent(value))),
            None => pairs.push((decode_percent(piece), String::new())),
        }
    }
    pairs
}

pub fn read_request(stream: &TcpStream) -> Result<Request, String> {
    let mut reader = BufReader::new(stream.try_clone().map_err(|error| format!("read failed: {error}"))?);
    let start = read_line(&mut reader)?;
    let mut parts = start.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let target = parts.next().unwrap_or("/").to_string();
    if method.is_empty() || !target.starts_with('/') {
        return Err("the request line is not a method and a path".to_string());
    }
    let (path, query) = match target.split_once('?') {
        Some((path, query)) => (decode_percent(path), split_query(query)),
        None => (decode_percent(&target), Vec::new()),
    };
    let mut headers: Vec<(String, String)> = Vec::new();
    loop {
        let line = read_line(&mut reader)?;
        if line.is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            headers.push((name.trim().to_ascii_lowercase(), value.trim().to_string()));
        }
    }
    let chunked = headers
        .iter()
        .any(|(name, value)| name == "transfer-encoding" && value.to_ascii_lowercase().contains("chunked"));
    let mut body: Vec<u8> = Vec::new();
    if chunked {
        loop {
            let line = read_line(&mut reader)?;
            let size_text = line.split(';').next().unwrap_or("").trim().to_string();
            let size = match usize::from_str_radix(&size_text, 16) {
                Ok(size) => size,
                Err(_) => return Err("a chunked body has a size that is not a number".to_string()),
            };
            if size == 0 {
                loop {
                    let trailer = read_line(&mut reader)?;
                    if trailer.is_empty() {
                        break;
                    }
                }
                break;
            }
            let mut piece = vec![0u8; size];
            reader.read_exact(&mut piece).map_err(|error| format!("read failed: {error}"))?;
            body.extend_from_slice(&piece);
            let _ = read_line(&mut reader)?;
        }
    } else {
        let length = headers
            .iter()
            .find(|(name, _)| name == "content-length")
            .and_then(|(_, value)| value.parse::<usize>().ok())
            .unwrap_or(0);
        body = vec![0u8; length];
        if length > 0 {
            reader.read_exact(&mut body).map_err(|error| format!("read failed: {error}"))?;
        }
    }
    Ok(Request { method, path, query, headers, body: String::from_utf8_lossy(&body).to_string() })
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        201 => "Created",
        202 => "Accepted",
        204 => "No Content",
        301 => "Moved Permanently",
        302 => "Found",
        303 => "See Other",
        304 => "Not Modified",
        307 => "Temporary Redirect",
        308 => "Permanent Redirect",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        409 => "Conflict",
        422 => "Unprocessable Entity",
        429 => "Too Many Requests",
        500 => "Internal Server Error",
        502 => "Bad Gateway",
        503 => "Service Unavailable",
        _ => "OK",
    }
}

pub fn write_response(stream: &mut TcpStream, status: u16, content_type: &str, location: Option<&str>, body: &str) -> Result<(), String> {
    let mut head = format!("HTTP/1.1 {status} {}\r\n", reason(status));
    head.push_str(&format!("content-type: {content_type}\r\n"));
    head.push_str(&format!("content-length: {}\r\n", body.len()));
    if let Some(location) = location {
        head.push_str(&format!("location: {location}\r\n"));
    }
    head.push_str("connection: close\r\n\r\n");
    let mut answer = head.into_bytes();
    answer.extend_from_slice(body.as_bytes());
    stream.write_all(&answer).map_err(|error| format!("write failed: {error}"))?;
    stream.flush().map_err(|error| format!("write failed: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_query_string() {
        let pairs = split_query("name=moss+language&kind=server&empty=");
        assert_eq!(pairs[0], ("name".to_string(), "moss language".to_string()));
        assert_eq!(pairs[1], ("kind".to_string(), "server".to_string()));
        assert_eq!(pairs[2], ("empty".to_string(), String::new()));
        assert_eq!(decode_percent("a%20b%2Fc"), "a b/c");
    }

    #[test]
    fn knows_its_status_lines() {
        assert_eq!(reason(200), "OK");
        assert_eq!(reason(404), "Not Found");
        assert_eq!(reason(500), "Internal Server Error");
    }
}
