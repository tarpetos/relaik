use crate::request::{received, send};
use crate::test_program::TestProgram;
use std::io::Read;
use std::net::TcpListener;
use std::time::{Duration, Instant};

const QUICK: Duration = Duration::from_secs(3);

#[test]
fn restart_refuses_nobody() {
    let program = TestProgram::in_empty_home("restart");
    let socket = TcpListener::bind("127.0.0.1:0").unwrap();
    let relay = program.serve_on(&socket);
    assert!(received(send(&socket, "GET /", &[], "")).starts_with("HTTP/1.1 200"));
    relay.stop_as_systemd_does();
    let asked_meanwhile = send(&socket, "GET /", &[], "");
    let _relay = program.serve_on(&socket);
    assert!(received(asked_meanwhile).starts_with("HTTP/1.1 200"));
}

#[test]
fn restart_does_not_wait_for_open_pages() {
    let program = TestProgram::in_empty_home("open-page");
    let cookie = format!("Cookie: agent-relay={}", program.printed(&["add", "ann"]).trim());
    let socket = TcpListener::bind("127.0.0.1:0").unwrap();
    let relay = program.serve_on(&socket);
    let mut page = send(&socket, "GET /api/events?after=0", &[&cookie], "");
    let mut beginning = [0; 12];
    page.read_exact(&mut beginning).unwrap();
    assert_eq!(&beginning, b"HTTP/1.1 200");
    let began = Instant::now();
    relay.stop_as_systemd_does();
    assert!(began.elapsed() < QUICK);
}
