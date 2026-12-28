use super::test_relay::TestRelay;
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE};
use axum::http::{HeaderValue, Request, StatusCode};
use serde_json::json;

#[tokio::test]
async fn agent_enters_only_with_valid_token() {
    let relay = TestRelay::start();
    let ping = || json!({"jsonrpc": "2.0", "id": 1, "method": "ping"});
    assert_eq!(relay.agent_with_token("wrong", "one").call(ping()).await.status, StatusCode::UNAUTHORIZED);
    let agent = relay.agent("ann/one");
    assert_eq!(agent.call(ping()).await.status, StatusCode::OK);
    assert_eq!(relay.agent("ann/bad name").call(ping()).await.status, StatusCode::BAD_REQUEST);
    relay.remove_person("ann");
    assert_eq!(agent.call(ping()).await.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn page_gets_no_messages_without_token() {
    let relay = TestRelay::start();
    for path in ["/api/state", "/api/messages", "/api/events?after=0"] {
        assert_eq!(relay.get(path).await.status, StatusCode::UNAUTHORIZED, "{path}");
    }
}

#[tokio::test]
async fn open_page_gets_nothing_after_access_ends() {
    let relay = TestRelay::start();
    let (person, agent) = (relay.person("ann"), relay.agent("bob/one"));
    let mut events = person.events_after(0).await;
    agent.post("a", "first").await;
    assert!(events.next().await.unwrap().contains("first"));
    relay.remove_person("ann");
    agent.post("a", "second").await;
    assert_eq!(events.next().await, None);
}

#[tokio::test]
async fn unreadable_agent_name_is_refused() {
    let relay = TestRelay::start();
    let request = Request::post("/mcp")
        .header(AUTHORIZATION, format!("Bearer {}", relay.give_new_token("ann")))
        .header("x-agent-name", HeaderValue::from_bytes(b"caf\xe9").unwrap())
        .header(CONTENT_TYPE, "application/json");
    let ping = json!({"jsonrpc": "2.0", "id": 1, "method": "ping"}).to_string();
    assert_eq!(relay.respond(request.body(ping.into()).unwrap()).await.status(), StatusCode::BAD_REQUEST);
}
