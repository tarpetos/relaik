use crate::test_program::TestProgram;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, Instant};

const PATIENCE: Duration = Duration::from_secs(10);
const QUICK: Duration = Duration::from_secs(3);

fn ask(socket: &TcpListener, path: &str, token: &str) -> TcpStream {
    let mut connection = TcpStream::connect(socket.local_addr().unwrap()).unwrap();
    connection.set_read_timeout(Some(PATIENCE)).unwrap();
    let headers = format!("Host: relay\r\nCookie: agent-relay={token}\r\nConnection: close");
    connection.write_all(format!("GET {path} HTTP/1.1\r\n{headers}\r\n\r\n").as_bytes()).unwrap();
    connection
}

fn received(mut connection: TcpStream) -> String {
    let mut text = String::new();
    connection.read_to_string(&mut text).unwrap();
    text
}

#[test]
fn restart_refuses_nobody() {
    let program = TestProgram::in_empty_home("restart");
    let socket = TcpListener::bind("127.0.0.1:0").unwrap();
    let relay = program.serve_on(&socket);
    assert!(received(ask(&socket, "/", "")).starts_with("HTTP/1.1 200"));
    relay.stop_as_systemd_does();
    let asked_meanwhile = ask(&socket, "/", "");
    let _relay = program.serve_on(&socket);
    assert!(received(asked_meanwhile).starts_with("HTTP/1.1 200"));
}

#[test]
fn restart_does_not_wait_for_open_pages() {
    let program = TestProgram::in_empty_home("open-page");
    let token = program.printed(&["add", "ann"]);
    let socket = TcpListener::bind("127.0.0.1:0").unwrap();
    let relay = program.serve_on(&socket);
    let mut page = ask(&socket, "/api/events?after=0", token.trim());
    let mut beginning = [0; 12];
    page.read_exact(&mut beginning).unwrap();
    assert_eq!(&beginning, b"HTTP/1.1 200");
    let began = Instant::now();
    relay.stop_as_systemd_does();
    assert!(began.elapsed() < QUICK);
}
