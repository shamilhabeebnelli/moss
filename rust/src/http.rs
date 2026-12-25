use std::io::{BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::time::Duration;

pub const DEFAULT_TIMEOUT_MS: u64 = 65_000;

pub struct Answer {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

#[derive(Debug)]
struct Target {
    secure: bool,
    host: String,
    port: u16,
    path: String,
}

fn bad_url() -> String {
    "invalid HTTP URL | code=ERR_INVALID_URL".to_string()
}

fn target_of(url: &str) -> Result<Target, String> {
    let (rest, secure) = match url.strip_prefix("http://") {
        Some(rest) => (rest, false),
        None => match url.strip_prefix("https://") {
            Some(rest) => (rest, true),
            None => return Err(bad_url()),
        },
    };
    let (authority, path) = match rest.find('/') {
        Some(at) => (&rest[..at], &rest[at..]),
        None => (rest, "/"),
    };
    if authority.is_empty() {
        return Err(bad_url());
    }
    let (host, port) = match authority.rsplit_once(':') {
        Some((host, port)) => match port.parse::<u16>() {
            Ok(port) => (host.to_string(), port),
            Err(_) => return Err(bad_url()),
        },
        None => (authority.to_string(), if secure { 443 } else { 80 }),
    };
    if host.is_empty() {
        return Err(bad_url());
    }
    Ok(Target { secure, host, port, path: path.to_string() })
}

fn code_of(error: &std::io::Error) -> String {
    match error.kind() {
        std::io::ErrorKind::ConnectionRefused => "ECONNREFUSED".to_string(),
        std::io::ErrorKind::ConnectionReset => "ECONNRESET".to_string(),
        std::io::ErrorKind::ConnectionAborted => "ECONNABORTED".to_string(),
        std::io::ErrorKind::BrokenPipe => "EPIPE".to_string(),
        std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock => "ETIMEDOUT".to_string(),
        std::io::ErrorKind::NotFound => "ENOTFOUND".to_string(),
        std::io::ErrorKind::PermissionDenied => "EACCES".to_string(),
        _ => "EIO".to_string(),
    }
}

fn errno_of(error: &std::io::Error) -> i32 {
    match error.kind() {
        std::io::ErrorKind::ConnectionRefused => -111,
        std::io::ErrorKind::ConnectionReset => -104,
        std::io::ErrorKind::ConnectionAborted => -103,
        std::io::ErrorKind::BrokenPipe => -32,
        std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock => -110,
        std::io::ErrorKind::NotFound => -2,
        std::io::ErrorKind::PermissionDenied => -13,
        _ => -5,
    }
}

fn read_failure(error: &std::io::Error, timeout_ms: u64) -> String {
    if error.kind() == std::io::ErrorKind::TimedOut || error.kind() == std::io::ErrorKind::WouldBlock {
        return format!("HTTP request exceeded {timeout_ms} ms | code=ETIMEDOUT");
    }
    let code = code_of(error);
    format!("read {code} | code={code} errno={} syscall=read", errno_of(error))
}

fn open(target: &Target, timeout_ms: u64) -> Result<TcpStream, String> {
    let addresses: Vec<SocketAddr> = match (target.host.as_str(), target.port).to_socket_addrs() {
        Ok(list) => list.collect(),
        Err(_) => {
            return Err(format!("getaddrinfo ENOTFOUND {} | code=ENOTFOUND errno=-3008 syscall=getaddrinfo", target.host));
        }
    };
    let mut failure = format!("connect ECONNREFUSED {}:{} | code=ECONNREFUSED errno=-111 syscall=connect", target.host, target.port);
    for address in &addresses {
        match TcpStream::connect_timeout(address, Duration::from_millis(timeout_ms)) {
            Ok(stream) => return Ok(stream),
            Err(error) => {
                let code = code_of(&error);
                failure = format!("connect {code} {address} | code={code} errno={} syscall=connect", errno_of(&error));
            }
        }
    }
    Err(failure)
}

fn read_head(reader: &mut BufReader<TcpStream>, timeout_ms: u64) -> Result<Vec<u8>, String> {
    let mut head = Vec::new();
    let mut byte = [0u8; 1];
    loop {
        match reader.read(&mut byte) {
            Ok(0) => return Err("the connection closed before the response headers | code=ECONNRESET".to_string()),
            Ok(_) => {
                head.push(byte[0]);
                if head.ends_with(b"\r\n\r\n") {
                    return Ok(head);
                }
                if head.len() > 128 * 1024 {
                    return Err("the response headers are longer than any real server sends".to_string());
                }
            }
            Err(error) => return Err(read_failure(&error, timeout_ms)),
        }
    }
}

fn read_exactly(reader: &mut BufReader<TcpStream>, count: usize, timeout_ms: u64) -> Result<Vec<u8>, String> {
    let mut body = vec![0u8; count];
    match reader.read_exact(&mut body) {
        Ok(()) => Ok(body),
        Err(error) => Err(read_failure(&error, timeout_ms)),
    }
}

fn read_to_end(reader: &mut BufReader<TcpStream>, timeout_ms: u64) -> Result<Vec<u8>, String> {
    let mut body = Vec::new();
    match reader.read_to_end(&mut body) {
        Ok(_) => Ok(body),
        Err(error) => Err(read_failure(&error, timeout_ms)),
    }
}

fn read_line(reader: &mut BufReader<TcpStream>, timeout_ms: u64) -> Result<String, String> {
    let mut line = Vec::new();
    let mut byte = [0u8; 1];
    loop {
        match reader.read(&mut byte) {
            Ok(0) => return Err("the chunked body ended early | code=ECONNRESET".to_string()),
            Ok(_) => {
                if byte[0] == b'\n' {
                    if line.last() == Some(&b'\r') {
                        line.pop();
                    }
                    return Ok(String::from_utf8_lossy(&line).to_string());
                }
                line.push(byte[0]);
            }
            Err(error) => return Err(read_failure(&error, timeout_ms)),
        }
    }
}

fn read_chunked(reader: &mut BufReader<TcpStream>, timeout_ms: u64) -> Result<Vec<u8>, String> {
    let mut body = Vec::new();
    loop {
        let line = read_line(reader, timeout_ms)?;
        let size_text = line.split(';').next().unwrap_or("").trim().to_string();
        let size = match usize::from_str_radix(&size_text, 16) {
            Ok(size) => size,
            Err(_) => return Err("a chunked body has a size that is not a number".to_string()),
        };
        if size == 0 {
            loop {
                let trailer = read_line(reader, timeout_ms)?;
                if trailer.is_empty() {
                    return Ok(body);
                }
            }
        }
        let piece = read_exactly(reader, size, timeout_ms)?;
        body.extend_from_slice(&piece);
        let _ = read_line(reader, timeout_ms)?;
    }
}

fn split_head(head: &[u8]) -> (String, Vec<(String, String)>) {
    let content = String::from_utf8_lossy(head).to_string();
    let mut lines = content.split("\r\n");
    let status_line = lines.next().unwrap_or("").to_string();
    let mut headers = Vec::new();
    for line in lines {
        if line.is_empty() {
            continue;
        }
        if let Some((name, value)) = line.split_once(':') {
            headers.push((name.trim().to_ascii_lowercase(), value.trim().to_string()));
        }
    }
    (status_line, headers)
}

fn header_value(headers: &[(String, String)], name: &str) -> Option<String> {
    let mut found: Option<String> = None;
    for (key, value) in headers {
        if key == name {
            found = Some(match found {
                Some(previous) => format!("{previous}, {value}"),
                None => value.clone(),
            });
        }
    }
    found
}

fn tls_request(target: &Target, request: &[u8], timeout_ms: u64) -> Result<Vec<u8>, String> {
    use rustls::pki_types::ServerName;
    let mut roots = rustls::RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let config = rustls::ClientConfig::builder()
        .with_root_certificates(roots)
        .with_no_client_auth();
    let name = ServerName::try_from(target.host.clone()).map_err(|_| "that host name is not one tls can ask for".to_string())?;
    let connection = rustls::ClientConnection::new(std::sync::Arc::new(config), name).map_err(|error| format!("tls refused the connection: {error}"))?;
    let socket = std::net::TcpStream::connect((target.host.as_str(), target.port)).map_err(|error| {
        let code = code_of(&error);
        format!("connect {code} {}:{} | code={code} errno={} syscall=connect", target.host, target.port, errno_of(&error))
    })?;
    let _ = socket.set_read_timeout(Some(Duration::from_millis(timeout_ms)));
    let _ = socket.set_write_timeout(Some(Duration::from_millis(timeout_ms)));
    let mut stream = rustls::StreamOwned::new(connection, socket);
    stream.write_all(request).map_err(|error| format!("tls write failed: {error}"))?;
    let mut answer = Vec::new();
    match stream.read_to_end(&mut answer) {
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::UnexpectedEof => {}
        Err(error) => return Err(format!("tls read failed: {error}")),
    }
    Ok(answer)
}


fn parse_answer(bytes: &[u8], timeout_ms: u64) -> Result<Answer, String> {
    let split = match bytes.windows(4).position(|window| window == b"\r\n\r\n") {
        Some(at) => at,
        None => return Err("the response ended before its headers did | code=ECONNRESET".to_string()),
    };
    let (status_line, headers) = split_head(&bytes[..split + 4]);
    let status = match status_line.split_whitespace().nth(1).and_then(|code| code.parse::<u16>().ok()) {
        Some(status) => status,
        None => return Err("the response does not start with a status line".to_string()),
    };
    let rest = &bytes[split + 4..];
    let chunked = match header_value(&headers, "transfer-encoding") {
        Some(value) => value.to_ascii_lowercase().contains("chunked"),
        None => false,
    };
    let body = if chunked {
        let mut out = Vec::new();
        let mut at = 0usize;
        loop {
            let end = match rest[at..].windows(2).position(|window| window == b"\r\n") {
                Some(offset) => at + offset,
                None => return Err("a chunked body ended early | code=ECONNRESET".to_string()),
            };
            let line = String::from_utf8_lossy(&rest[at..end]).to_string();
            let size_text = line.split(';').next().unwrap_or("").trim().to_string();
            let size = match usize::from_str_radix(&size_text, 16) {
                Ok(size) => size,
                Err(_) => return Err("a chunked body has a size that is not a number".to_string()),
            };
            at = end + 2;
            if size == 0 {
                break;
            }
            let take = size.min(rest.len().saturating_sub(at));
            out.extend_from_slice(&rest[at..at + take]);
            at += take + 2;
        }
        out
    } else if let Some(length) = header_value(&headers, "content-length").and_then(|value| value.parse::<usize>().ok()) {
        rest[..length.min(rest.len())].to_vec()
    } else {
        let _ = timeout_ms;
        rest.to_vec()
    };
    Ok(Answer { status, headers, body })
}

pub fn request(method: &str, url: &str, headers: &[(String, String)], body: Option<&[u8]>, timeout_ms: u64) -> Result<Answer, String> {
    let target = target_of(url)?;
    let mut stream = open(&target, timeout_ms)?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(timeout_ms)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(timeout_ms)));
    let host_header = if target.port == 80 { target.host.clone() } else { format!("{}:{}", target.host, target.port) };
    let mut request = format!("{method} {} HTTP/1.1\r\nHost: {host_header}\r\nConnection: close\r\nUser-Agent: moss\r\n", target.path);
    let mut has_length = false;
    let mut has_type = false;
    for (name, value) in headers {
        let lowered = name.to_ascii_lowercase();
        if lowered == "content-length" {
            has_length = true;
        }
        if lowered == "content-type" {
            has_type = true;
        }
        if lowered == "host" || lowered == "connection" {
            continue;
        }
        request.push_str(&format!("{name}: {value}\r\n"));
    }
    if let Some(data) = body {
        if !has_type {
            request.push_str("content-type: application/x-www-form-urlencoded\r\n");
        }
        if !has_length {
            request.push_str(&format!("content-length: {}\r\n", data.len()));
        }
    }
    request.push_str("\r\n");
    if target.secure {
        let answer = tls_request(&target, request.as_bytes(), timeout_ms)?;
        return parse_answer(&answer, timeout_ms);
    }
    if let Err(error) = stream.write_all(request.as_bytes()) {
        let code = code_of(&error);
        return Err(format!("write {code} | code={code} errno={} syscall=write", errno_of(&error)));
    }
    if let Some(data) = body {
        if let Err(error) = stream.write_all(data) {
            let code = code_of(&error);
            return Err(format!("write {code} | code={code} syscall=write"));
        }
    }
    if let Err(error) = stream.flush() {
        let code = code_of(&error);
        return Err(format!("write {code} | code={code} errno={} syscall=write", errno_of(&error)));
    }
    let mut reader = BufReader::new(stream);
    let head = read_head(&mut reader, timeout_ms)?;
    let (status_line, headers) = split_head(&head);
    let status = match status_line.split_whitespace().nth(1).and_then(|code| code.parse::<u16>().ok()) {
        Some(status) => status,
        None => return Err("the response does not start with a status line".to_string()),
    };
    let chunked = match header_value(&headers, "transfer-encoding") {
        Some(value) => value.to_ascii_lowercase().contains("chunked"),
        None => false,
    };
    let body = if chunked {
        read_chunked(&mut reader, timeout_ms)?
    } else if let Some(length) = header_value(&headers, "content-length").and_then(|value| value.parse::<usize>().ok()) {
        read_exactly(&mut reader, length, timeout_ms)?
    } else {
        read_to_end(&mut reader, timeout_ms)?
    };
    Ok(Answer { status, headers, body })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_plain_url() {
        let target = target_of("http://example.com/a/b?c=1").unwrap();
        assert_eq!(target.host, "example.com");
        assert_eq!(target.port, 80);
        assert_eq!(target.path, "/a/b?c=1");
        let target = target_of("http://127.0.0.1:8080").unwrap();
        assert_eq!(target.port, 8080);
        assert_eq!(target.path, "/");
    }

    #[test]
    fn refuses_what_it_cannot_speak() {
        assert!(target_of("ftp://example.com/").unwrap_err().contains("invalid HTTP URL"));
        assert!(target_of("http://").unwrap_err().contains("invalid HTTP URL"));
    }

    #[test]
    fn reads_a_secure_url() {
        let target = target_of("https://example.com/a").unwrap();
        assert!(target.secure);
        assert_eq!(target.port, 443);
        assert_eq!(target.path, "/a");
        let target = target_of("https://example.com:8443/").unwrap();
        assert_eq!(target.port, 8443);
    }

    #[test]
    fn reads_an_answer_from_bytes() {
        let answer = parse_answer(b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 5\r\n\r\nhello", 65000).unwrap();
        assert_eq!(answer.status, 200);
        assert_eq!(answer.body, b"hello".to_vec());
        let answer = parse_answer(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n\r\n", 65000).unwrap();
        assert_eq!(answer.body, b"hello".to_vec());
    }

    #[test]
    fn reads_headers_and_chunks() {
        let (status_line, headers) = split_head(b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nX-Moss: yes\r\n\r\n");
        assert_eq!(status_line, "HTTP/1.1 200 OK");
        assert_eq!(header_value(&headers, "content-type").unwrap(), "text/plain");
        assert_eq!(header_value(&headers, "x-moss").unwrap(), "yes");
    }
}
