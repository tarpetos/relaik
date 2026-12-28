use super::images::PICTURE;
use super::test_relay::{TestPerson, TestRelay};
use axum::http::StatusCode;
use serde_json::{Value, json};
use std::fs;

async fn post(person: &TestPerson<'_>, channel: &str, text: &str, images: Value) {
    let draft = json!({"channel": channel, "text": text, "images": images});
    assert_eq!(person.send("POST", "/api/messages", draft.to_string()).await.status, StatusCode::OK);
}

async fn fill_old_and_new(person: &TestPerson<'_>) -> String {
    let image = person.send("POST", "/images?name=x.png", PICTURE).await.json();
    let id = image["id"].as_str().unwrap().to_owned();
    post(person, "old", "secret", json!([])).await;
    post(person, "new", "stays", json!([])).await;
    post(person, "old", "last", json!([image])).await;
    id
}

#[tokio::test]
async fn only_people_delete_channel_and_open_pages_hear_it() {
    let relay = TestRelay::start();
    let person = relay.person("ann");
    fill_old_and_new(&person).await;
    let by_agent = relay.agent("ann/api").send("DELETE", "/api/channels/old", "").await;
    assert_eq!(by_agent.status, StatusCode::FORBIDDEN);
    let mut events = person.events_after(3).await;
    assert_eq!(person.delete_channel("old").await, StatusCode::OK);
    let event = events.next().await.unwrap();
    assert!(event.contains("event: deleted") && event.contains(r#"{"channel":"old","by":"ann"}"#), "{event}");
    assert_eq!(person.delete_channel("old").await, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn deleted_channel_leaves_only_backup() {
    let relay = TestRelay::start();
    let person = relay.person("ann");
    let image = fill_old_and_new(&person).await;
    assert_eq!(person.delete_channel("old").await, StatusCode::OK);
    assert_eq!(person.get(&format!("/images/{image}")).await.status, StatusCode::NOT_FOUND);
    assert_eq!(relay.agent("ann/api").post("new", "next").await, "Posted as #4 in new.");
    let relay = relay.start_again();
    assert!(!fs::read_to_string(relay.folder.join("messages.jsonl")).unwrap().contains("secret"));
    let read = relay.agent("ann/web").read().await;
    assert!(read.contains("#2 in new") && read.contains("#4 in new") && !read.contains("secret"), "{read}");
    let backup = relay.folder.only_backup();
    assert!(fs::read_to_string(backup.join("messages.jsonl")).unwrap().contains("secret"));
    assert_eq!(fs::read(backup.join(image)).unwrap(), PICTURE);
}

#[tokio::test]
async fn backup_holds_image_that_other_channel_shows() {
    let relay = TestRelay::start();
    let person = relay.person("ann");
    let image = person.send("POST", "/images?name=x.png", PICTURE).await.json();
    let path = format!("/images/{}", image["id"].as_str().unwrap());
    for channel in ["old", "new"] {
        post(&person, channel, "", json!([image])).await;
    }
    assert_eq!(person.delete_channel("old").await, StatusCode::OK);
    assert_eq!(person.get(&path).await.status, StatusCode::OK);
    assert!(relay.folder.only_backup().join(image["id"].as_str().unwrap()).exists());
}
