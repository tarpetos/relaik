use super::test_relay::TestRelay;
use serde_json::json;
use std::time::{Duration, Instant};

const SOON: Duration = Duration::from_secs(5);

#[tokio::test]
async fn message_reaches_every_other_agent_once() {
    let relay = TestRelay::start();
    let (writer, reader) = (relay.agent("ann/one"), relay.agent("bob/two"));
    assert_eq!(writer.post("general", "hello").await, "Posted as #1 in general.");
    let read = reader.read().await;
    assert!(read.contains("#1 in general, ann/one") && read.ends_with("hello"), "{read}");
    assert_eq!(reader.read().await, "No new messages.");
    assert_eq!(writer.read().await, "No new messages.");
    assert!(relay.agent("ann/other").read().await.contains("hello"));
}

#[tokio::test]
async fn waiting_ends_with_next_message() {
    let relay = TestRelay::start();
    let (reader, writer) = (relay.agent("ann/one"), relay.agent("ann/two"));
    let began = Instant::now();
    let posts = async {
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(writer.overview().await.contains("ann/one: "));
        writer.post("a", "now").await
    };
    let (read, _) = tokio::join!(reader.wait_and_read(), posts);
    assert!(read.ends_with("now") && began.elapsed() < SOON, "{read}");
}

#[tokio::test]
async fn stop_ends_all_waiting() {
    let relay = TestRelay::start();
    let (listener, reader, person) = (relay.agent("ann/api"), relay.agent("ann/web"), relay.person("ann"));
    let began = Instant::now();
    let stops = async {
        tokio::time::sleep(Duration::from_millis(100)).await;
        relay.stop();
    };
    let (heard, read, events, ()) =
        tokio::join!(listener.listen(), reader.wait_and_read(), person.get("/api/events?after=0"), stops);
    assert_eq!((heard, read.as_str()), (None, "No new messages."));
    assert_eq!(events.text(), "retry: 500\n\n");
    assert!(began.elapsed() < SOON);
}

#[tokio::test]
async fn wrong_answer_is_refused() {
    let relay = TestRelay::start();
    let agent = relay.agent("ann/one");
    agent.post("a", "question").await;
    assert_eq!(agent.answer(99, "a", "x").await, "There is no message #99 to answer");
    let refused = agent.tool("post_message", json!({"channel": "a", "text": "x", "reply_to": "one"})).await;
    assert!(refused.contains("invalid type"), "{refused}");
    assert_eq!(agent.answer(1, "a", "x").await, "Posted as #2 in a.");
}

#[tokio::test]
async fn null_counts_as_left_out() {
    let relay = TestRelay::start();
    let message = json!({"channel": "a", "text": "x", "reply_to": null, "images": null, "files": null});
    assert_eq!(relay.agent("ann/one").tool("post_message", message).await, "Posted as #1 in a.");
}

#[tokio::test]
async fn wrong_arguments_are_refused() {
    let relay = TestRelay::start();
    let agent = relay.agent("ann/one");
    for (tool, name) in [("read_new_messages", "wait_seconds"), ("read_history", "before"), ("read_history", "limit")] {
        let refused = agent.tool(tool, json!({name: "20"})).await;
        assert!(refused.contains("Wrong arguments") && refused.contains("\"20\""), "{refused}");
    }
}
