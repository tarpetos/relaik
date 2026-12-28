use super::test_relay::{ADDRESS, TestRelay, link};
use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::middleware::{Next, from_fn};
use axum::response::IntoResponse;
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::task::spawn_blocking;

#[tokio::test(start_paused = true)]
async fn listener_wakes_only_for_its_agent() {
    let relay = TestRelay::start();
    let (agent, other) = (relay.agent("ann/api"), relay.agent("bob/web"));
    agent.post("a", "@ann/api is me").await;
    other.post("a", "for nobody").await;
    assert_eq!(agent.listen().await, None);
    other.answer(1, "a", "an answer").await;
    assert!(agent.listen().await.unwrap().contains("#3 in a"));
    assert!(agent.read().await.contains("an answer"));
    assert_eq!(agent.listen().await, None);
    let later = async {
        tokio::time::sleep(Duration::from_secs(30)).await;
        other.post("a", "@api are you there?").await
    };
    let heard = tokio::join!(agent.listen(), later).0.unwrap();
    assert!(heard.starts_with("bob/web wrote #4 in a"), "{heard}");
    assert_eq!(relay.agent("ann/other").listen().await, None);
}

#[tokio::test]
async fn listener_needs_valid_key() {
    let relay = TestRelay::start();
    let overview = relay.agent("ann/api").overview().await;
    let old_link = link(&overview, "/wait");
    let token = relay.give_new_token("ann");
    let new_link = link(&relay.agent("ann/api").overview().await, "/wait");
    assert_ne!(old_link, new_link);
    for wrong in [old_link, format!("/wait?agent=ann/api&key={token}"), "/wait?agent=eve/x&key=".into()] {
        let response = relay.get(&wrong).await;
        assert_eq!(response.status, StatusCode::OK, "{wrong}");
        assert!(response.text().starts_with("This listener is not valid"), "{wrong}");
    }
}

#[tokio::test]
async fn listener_sleeps_through_error_page() {
    let relay = TestRelay::start();
    relay.agent("bob/web").post("a", "@ann/api hello").await;
    let overview = relay.agent("ann/api").overview().await;
    let command = overview.lines().find(|line| line.contains("/wait?")).unwrap();

    static ASKED: AtomicUsize = AtomicUsize::new(0);
    let tunnel = relay.router.clone().layer(from_fn(async |request: Request<Body>, next: Next| {
        match ASKED.fetch_add(1, Ordering::Relaxed) {
            0 => (StatusCode::NOT_FOUND, "<!DOCTYPE html>").into_response(),
            _ => next.run(request).await,
        }
    }));
    let socket = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = socket.local_addr().unwrap().to_string();
    let command = command.replace(ADDRESS, &address);
    assert!(command.contains(&address), "{command}");
    tokio::spawn(async { axum::serve(socket, tunnel).await });

    let heard = spawn_blocking(|| Command::new("sh").arg("-c").arg(command).output()).await.unwrap().unwrap();
    let heard = String::from_utf8(heard.stdout).unwrap();
    assert!(heard.starts_with("bob/web wrote #1 in a"), "{heard}");
    assert_eq!(ASKED.load(Ordering::Relaxed), 2);
}
