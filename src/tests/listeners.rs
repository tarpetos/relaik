use super::test_relay::{TestRelay, link};
use axum::http::StatusCode;
use std::time::Duration;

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
