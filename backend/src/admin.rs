//! The Meitou server's web administration API, reached through a Wings query tunnel.
//!
//! The admin listener binds inside the server's container only (`--admin-bind 0.0.0.0` with no
//! published port), so nothing outside the node reaches it; Wings opens the socket from the node's
//! side and relays it. Requests are plain HTTP/1.0 (`Connection: close`, no chunked bodies), the
//! smallest client that Kestrel answers. Credentials come from the file `start.sh` writes at each
//! start ([`crate::meitou::ADMIN_SECRET`]), so they always match the running server.
use crate::{meitou, wings::Wings};
use axum::http::StatusCode;
use base64::Engine;
use shared::response::ApiResponse;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// Biggest answer read from the server (the map image is the largest one, a few MiB).
const MAX_RESPONSE: usize = 24 * 1024 * 1024;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);

pub struct Response {
    pub status: u16,
    pub content_type: String,
    pub body: Vec<u8>,
}

impl Response {
    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }
}

/// Why the admin API could not answer; shown to the user as it is.
#[derive(Debug)]
pub struct AdminError(pub String);

impl AdminError {
    /// A 502 response carrying the message.
    pub fn response(self) -> ApiResponse {
        ApiResponse::error(self.0).with_status(StatusCode::BAD_GATEWAY)
    }
}

fn unavailable(message: impl Into<String>) -> AdminError {
    AdminError(message.into())
}

pub struct Admin<'w, 'a> {
    wings: &'w Wings<'a>,
    port: u16,
    authorization: String,
}

impl<'w, 'a> Admin<'w, 'a> {
    /// Reads the admin port and password the running server was started with.
    pub async fn connect(wings: &'w Wings<'a>) -> Result<Self, AdminError> {
        let secret = wings
            .read(meitou::ADMIN_SECRET, 4096)
            .await
            .map_err(|_| unavailable(format!("{} could not be read", meitou::ADMIN_SECRET)))?;
        let Some(secret) = secret else {
            return Err(unavailable(
                "the server has not started with web administration yet: start it once with this egg version",
            ));
        };
        let (port, password) = meitou::parse_admin_secret(&String::from_utf8_lossy(&secret))
            .ok_or_else(|| unavailable(format!("{} is malformed", meitou::ADMIN_SECRET)))?;
        let token = base64::engine::general_purpose::STANDARD.encode(format!("admin:{password}"));
        Ok(Self {
            wings,
            port,
            authorization: format!("Basic {token}"),
        })
    }

    /// Sends one request and returns the answer, whatever its status.
    async fn send(
        &self,
        method: &str,
        path_and_query: &str,
        json_body: Option<&[u8]>,
        timeout: Duration,
    ) -> Result<Response, AdminError> {
        if !path_and_query.starts_with('/') || path_and_query.chars().any(char::is_control) {
            return Err(unavailable("invalid admin path"));
        }
        let mut request = format!(
            "{method} {path_and_query} HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\nAuthorization: {auth}\r\nAccept: */*\r\nConnection: close\r\nUser-Agent: Calagopus-Meitou\r\n",
            port = self.port,
            auth = self.authorization,
        );
        if let Some(body) = json_body {
            request.push_str(&format!(
                "Content-Type: application/json\r\nX-Meitou: admin\r\nContent-Length: {}\r\n",
                body.len()
            ));
        }
        request.push_str("\r\n");
        let mut bytes = request.into_bytes();
        if let Some(body) = json_body {
            bytes.extend_from_slice(body);
        }

        let exchange = async {
            let mut tunnel = self
                .wings
                .client()
                .open_tunnel_tcp(self.wings.server_uuid(), self.port)
                .await
                .map_err(|err| std::io::Error::other(anyhow::Error::from(err)))?;
            tunnel.write_all(&bytes).await?;
            tunnel.flush().await?;
            // the tunnel does not always report the server closing the connection, so stop as
            // soon as the answer is complete instead of waiting for the end of the stream
            let mut raw = Vec::new();
            let mut chunk = vec![0u8; 64 * 1024];
            loop {
                let read = tunnel.read(&mut chunk).await?;
                if read == 0 {
                    break;
                }
                raw.extend_from_slice(&chunk[..read]);
                if raw.len() > MAX_RESPONSE || response_complete(&raw) {
                    break;
                }
            }
            Ok::<_, std::io::Error>(raw)
        };
        let raw = match tokio::time::timeout(timeout, exchange).await {
            Ok(Ok(raw)) => raw,
            Ok(Err(err)) => {
                tracing::debug!("meitou admin request failed: {err}");
                return Err(unavailable(
                    "the Meitou server did not answer: is it running and fully started?",
                ));
            }
            Err(_) => return Err(unavailable("the Meitou server took too long to answer")),
        };
        if raw.len() > MAX_RESPONSE {
            return Err(unavailable("the Meitou server's answer is too large"));
        }
        parse_response(&raw).ok_or_else(|| unavailable("the Meitou server sent an invalid answer"))
    }

    /// GET returning the body of a 2xx answer, with the server's errors mapped.
    pub async fn get(&self, path_and_query: &str) -> Result<Response, AdminError> {
        checked(
            self.send("GET", path_and_query, None, REQUEST_TIMEOUT)
                .await?,
        )
    }

    /// Runs one console command (the same dispatcher as RCON) and returns its text answer.
    pub async fn command(&self, line: &str) -> Result<String, AdminError> {
        let body = serde_json::to_vec(line).map_err(|err| unavailable(err.to_string()))?;
        // The game can wait five minutes for a save to finish before replying.
        let timeout = match line.split_whitespace().next() {
            Some("save" | "stop") => Duration::from_secs(310),
            _ => REQUEST_TIMEOUT,
        };
        let response = self.send("POST", "/api/rcon", Some(&body), timeout).await?;
        Ok(checked(response)?.text())
    }
}

fn checked(response: Response) -> Result<Response, AdminError> {
    match response.status {
        200..=299 => Ok(response),
        401 => Err(unavailable(
            "the Meitou server refused the admin password: restart it so it reads the current one",
        )),
        503 => Err(unavailable(
            "the Meitou server is busy, try again in a moment",
        )),
        status => Err(unavailable(format!(
            "the Meitou server answered {status}: {}",
            response.text().chars().take(200).collect::<String>()
        ))),
    }
}

/// Whether `raw` holds a whole answer: headers plus `Content-Length` bytes, or a chunked body up
/// to its last chunk. Answers without either end with the connection.
pub fn response_complete(raw: &[u8]) -> bool {
    let Some(split) = raw.windows(4).position(|window| window == b"\r\n\r\n") else {
        return false;
    };
    let Ok(head) = std::str::from_utf8(&raw[..split]) else {
        return false;
    };
    let body = &raw[split + 4..];
    let mut chunked = false;
    for line in head.lines().skip(1) {
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        let (name, value) = (name.trim(), value.trim());
        if name.eq_ignore_ascii_case("content-length") {
            return value
                .parse::<usize>()
                .is_ok_and(|length| body.len() >= length);
        }
        if name.eq_ignore_ascii_case("transfer-encoding")
            && value.to_ascii_lowercase().contains("chunked")
        {
            chunked = true;
        }
    }
    let status_without_body = head
        .split_whitespace()
        .nth(1)
        .is_some_and(|status| status == "204" || status == "304" || status.starts_with('1'));
    status_without_body || (chunked && body.ends_with(b"0\r\n\r\n"))
}

/// Splits an HTTP/1.x answer into status, content type and body (decoding a chunked body too).
pub fn parse_response(raw: &[u8]) -> Option<Response> {
    let split = raw.windows(4).position(|window| window == b"\r\n\r\n")?;
    let head = std::str::from_utf8(&raw[..split]).ok()?;
    let mut body = raw[split + 4..].to_vec();
    let mut lines = head.split("\r\n");
    let status_line = lines.next()?;
    let mut parts = status_line.splitn(3, ' ');
    if !parts.next()?.starts_with("HTTP/1.") {
        return None;
    }
    let status: u16 = parts.next()?.parse().ok()?;
    let mut content_type = String::new();
    let mut chunked = false;
    let mut length = None;
    for line in lines {
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        let value = value.trim();
        match name.trim().to_ascii_lowercase().as_str() {
            "content-type" => content_type = value.to_string(),
            "transfer-encoding" => chunked = value.eq_ignore_ascii_case("chunked"),
            "content-length" => length = value.parse::<usize>().ok(),
            _ => {}
        }
    }
    if chunked {
        body = decode_chunked(&body)?;
    } else if let Some(length) = length {
        body.truncate(length);
    }
    Some(Response {
        status,
        content_type,
        body,
    })
}

fn decode_chunked(mut data: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    loop {
        let line_end = data.windows(2).position(|window| window == b"\r\n")?;
        let size_text = std::str::from_utf8(&data[..line_end]).ok()?;
        let size = usize::from_str_radix(size_text.split(';').next()?.trim(), 16).ok()?;
        data = &data[line_end + 2..];
        if size == 0 {
            return Some(out);
        }
        if data.len() < size {
            return None;
        }
        out.extend_from_slice(&data[..size]);
        data = data.get(size + 2..)?;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_plain_and_chunked_answers() {
        let plain = parse_response(
            b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n[]extra",
        )
        .unwrap();
        assert_eq!(plain.status, 200);
        assert_eq!(plain.content_type, "application/json");
        assert_eq!(plain.body, b"[]");

        let chunked = parse_response(
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\nWiki\r\n5\r\npedia\r\n0\r\n\r\n",
        )
        .unwrap();
        assert_eq!(chunked.body, b"Wikipedia");

        let unauthorized = parse_response(b"HTTP/1.1 401 Unauthorized\r\n\r\n").unwrap();
        assert!(response_complete(
            b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n"
        ));
        assert!(!response_complete(
            b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nab"
        ));
        assert!(response_complete(
            b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\n[]"
        ));
        assert!(!response_complete(
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\nWiki\r\n"
        ));
        assert!(response_complete(
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\nWiki\r\n0\r\n\r\n"
        ));
        assert!(!response_complete(b"HTTP/1.1 200 OK\r\n"));
        assert_eq!(unauthorized.status, 401);
        assert!(unauthorized.body.is_empty());
        assert!(parse_response(b"garbage").is_none());
    }
}
