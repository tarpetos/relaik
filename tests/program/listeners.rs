use crate::request::{received, send};
use crate::test_program::TestProgram;
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::process::{Command, Stdio};

const JSON: &str = "Content-Type: application/json";
const ERROR_PAGE: &[u8] = b"HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 15\r\n\r\n<!DOCTYPE html>";

fn listener_command(socket: &TcpListener, token: &str) -> String {
    let access = format!("Authorization: Bearer {token}");
    let call =
        json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "overview", "arguments": {}}});
    let response = received(send(socket, "POST /mcp", &[JSON, &access, "X-Agent-Name: api"], &call.to_string()));
    let (_, body) = response.split_once("\r\n\r\n").unwrap();
    let body: Value = serde_json::from_str(body).unwrap();
    let overview = body["result"]["content"][0]["text"].as_str().unwrap();
    overview.lines().find(|line| line.contains("/wait?")).unwrap().to_owned()
}

#[test]
fn listener_sleeps_through_error_page() {
    let program = TestProgram::in_empty_home("listener");
    let token = program.printed(&["add", "ann"]);
    let socket = TcpListener::bind("127.0.0.1:0").unwrap();
    let relay = program.serve_on(&socket);
    let command = listener_command(&socket, token.trim());
    relay.stop_as_systemd_does();

    let listener = Command::new("timeout").args(["20", "sh", "-c", &command]).stdout(Stdio::piped()).spawn().unwrap();
    socket.set_nonblocking(false).unwrap();
    let (mut connection, _) = socket.accept().unwrap();
    let request: Vec<_> =
        BufReader::new(&connection).lines().map_while(Result::ok).take_while(|line| !line.is_empty()).collect();
    assert!(request[0].starts_with("GET /wait?"), "{request:?}");
    connection.write_all(ERROR_PAGE).unwrap();
    drop(connection);

    let _relay = program.serve_on(&socket);
    let cookie = format!("Cookie: agent-relay={}", token.trim());
    let message = json!({"channel": "a", "text": "@ann/api hello"});
    let posted = received(send(&socket, "POST /api/messages", &[JSON, &cookie], &message.to_string()));
    assert!(posted.starts_with("HTTP/1.1 200"), "{posted}");
    let heard = String::from_utf8(listener.wait_with_output().unwrap().stdout).unwrap();
    assert!(heard.starts_with("ann wrote #1 in a"), "{heard}");
}
