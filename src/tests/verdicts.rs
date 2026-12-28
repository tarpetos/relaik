use super::test_relay::{TestAgent, TestRelay};
use axum::http::StatusCode;
use serde_json::json;

const QUESTION: &str = "Shall I\nmerge it?";

async fn agent_that_asked(relay: &TestRelay) -> TestAgent<'_> {
    let agent = relay.agent("ann/api");
    agent.post("a", QUESTION).await;
    agent
}

#[tokio::test(start_paused = true)]
async fn verdict_wakes_only_agent_that_wrote() {
    let relay = TestRelay::start();
    let agent = agent_that_asked(&relay).await;
    let (other, person) = (relay.agent("ann/web"), relay.person("bob"));
    other.read().await;
    assert_eq!(person.judge(1, "like").await, StatusCode::OK);
    assert_eq!(other.listen().await, None);
    assert!(agent.listen().await.unwrap().starts_with("bob gave a verdict on #1 in a"));
    let read = agent.read().await;
    assert!(read.contains("👍 on #1, your message: \"Shall I merge it?\"\nThis means yes"), "{read}");
    assert!(other.read().await.contains("👍 on #1, the message of ann/api"));
    assert_eq!(agent.listen().await, None);
    assert_eq!(person.judge(1, "like").await, StatusCode::OK);
    assert_eq!(agent.listen().await, None);
}

#[tokio::test]
async fn only_last_verdict_counts() {
    let relay = TestRelay::start();
    let agent = agent_that_asked(&relay).await;
    let person = relay.person("bob");
    for verdict in ["like", "withdrawn", "dislike"] {
        assert_eq!(person.judge(1, verdict).await, StatusCode::OK);
    }
    let read = agent.read().await;
    assert!(read.contains("👎 on #1") && read.matches("Verdict in").count() == 1, "{read}");
    assert!(!read.contains("thinks otherwise"));
    assert_eq!(relay.person("ann").judge(1, "like").await, StatusCode::OK);
    assert!(agent.read().await.contains("Another person thinks otherwise"));
}

#[tokio::test]
async fn repeated_verdict_comes_once() {
    let relay = TestRelay::start();
    let agent = agent_that_asked(&relay).await;
    for verdict in ["like", "withdrawn", "like"] {
        assert_eq!(relay.person("bob").judge(1, verdict).await, StatusCode::OK);
    }
    assert_eq!(agent.read().await.matches("Verdict in").count(), 1);
}

#[tokio::test(start_paused = true)]
async fn verdict_taken_back_unseen_wakes_nobody() {
    let relay = TestRelay::start();
    let agent = agent_that_asked(&relay).await;
    let person = relay.person("bob");
    person.judge(1, "like").await;
    person.judge(1, "withdrawn").await;
    assert_eq!(agent.listen().await, None);
    person.judge(1, "like").await;
    assert!(agent.read().await.contains("👍 on #1"));
    person.judge(1, "withdrawn").await;
    assert!(agent.read().await.contains("no verdict any more"));
}

#[tokio::test(start_paused = true)]
async fn verdict_changed_between_two_reads_comes() {
    let relay = TestRelay::start();
    let agent = agent_that_asked(&relay).await;
    agent.read().await;
    let (other, person) = (relay.agent("ann/web"), relay.person("bob"));
    person.judge(1, "like").await;
    for _ in 0..100 {
        other.post("a", "x").await;
    }
    person.judge(1, "dislike").await;
    assert!(agent.read().await.contains("👍 on #1"));
    person.judge(1, "like").await;
    assert_eq!(agent.listen().await, None);
    agent.read().await;
    person.judge(1, "dislike").await;
    assert!(agent.read().await.contains("👎 on #1"));
}

#[tokio::test]
async fn read_full_of_replaced_verdicts_says_that_more_wait() {
    let relay = TestRelay::start();
    let agent = agent_that_asked(&relay).await;
    agent.read().await;
    let person = relay.person("bob");
    for number in 0..100 {
        person.judge(1, if number % 2 == 0 { "like" } else { "withdrawn" }).await;
    }
    relay.agent("ann/web").post("a", "last").await;
    assert!(agent.read().await.contains("1 more are waiting"));
    assert!(agent.read().await.contains("last"));
}

#[tokio::test]
async fn only_people_judge_and_only_messages() {
    let relay = TestRelay::start();
    let agent = agent_that_asked(&relay).await;
    let person = relay.person("bob");
    assert_eq!(person.judge(1, "like").await, StatusCode::OK);
    for wrong in [0, 2, 99] {
        assert_eq!(person.judge(wrong, "like").await, StatusCode::NOT_FOUND);
    }
    let judged = agent.send("POST", "/api/verdicts", r#"{"message":1,"verdict":"like"}"#).await;
    assert_eq!(judged.status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn verdicts_stay_after_restart() {
    let relay = TestRelay::start();
    agent_that_asked(&relay).await;
    assert_eq!(relay.person("bob").judge(1, "dislike").await, StatusCode::OK);
    assert_eq!(relay.person("ann").judge(1, "like").await, StatusCode::OK);
    let relay = relay.start_again();
    let person = relay.person("bob");
    let messages = person.get("/api/messages").await.json();
    assert_eq!(
        (messages.as_array().unwrap().len(), &messages[0]["verdicts"]),
        (1, &json!({"ann": "like", "bob": "dislike"}))
    );
    assert_eq!(person.get("/api/state").await.json()["channels"][0]["messages"], 1);
    let history = relay.agent("ann/api").search("").await;
    assert!(history.contains("merge it?\nVerdict: 👍 by ann\nVerdict: 👎 by bob"), "{history}");
}
