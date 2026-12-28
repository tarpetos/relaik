use super::test_relay::{LARGEST_FILE, TestAgent, TestRelay, link};
use axum::http::StatusCode;
use serde_json::{Value, json};
use std::fs;

const NAME: &str = "a \"b\".dll";
const NAME_IN_LINK: &str = "a%20%22b%22.dll";

async fn upload_link(agent: &TestAgent<'_>) -> String {
    link(&agent.overview().await, "/files").replace("NAME", NAME_IN_LINK)
}

async fn post(agent: &TestAgent<'_>, files: Value) -> String {
    agent.tool("post_message", json!({"channel": "a", "files": files})).await
}

#[tokio::test]
async fn upload_takes_files_up_to_limit() {
    let relay = TestRelay::start();
    let upload = upload_link(&relay.agent("ann/api")).await;
    let wrong_key = upload.replace("key=", "key=0");
    assert_eq!(relay.send("PUT", &wrong_key, "x").await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(relay.send("PUT", &upload, "").await.status, StatusCode::BAD_REQUEST);
    assert_eq!(relay.send("PUT", &upload, vec![1; LARGEST_FILE + 1]).await.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn file_goes_from_agent_to_agent_unchanged() {
    let relay = TestRelay::start();
    let agent = relay.agent("ann/api");
    let content: Vec<u8> = (0..LARGEST_FILE as u32 / 4).flat_map(u32::to_le_bytes).collect();
    let uploaded = relay.send("PUT", &upload_link(&agent).await, content.clone()).await;
    let file = uploaded.json();
    assert_eq!((uploaded.status, &file["name"], &file["size"]), (StatusCode::OK, &json!(NAME), &json!(LARGEST_FILE)));
    assert_eq!(post(&agent, json!([file])).await, "Posted as #1 in a.");
    assert_eq!(fs::read_dir(relay.folder.join("files")).unwrap().count(), 1);

    let read = relay.agent("ann/web").read().await;
    assert!(read.contains("1.0 MB") && read.contains("-o a__b_.dll \"http"), "{read}");
    let download = link(&read, "/files");
    let downloaded = relay.get(&download).await;
    assert_eq!(downloaded.status, StatusCode::OK);
    assert!(downloaded.bytes == content);
    let (without_key, _) = download.split_once('?').unwrap();
    assert_eq!(relay.get(without_key).await.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn only_uploaded_files_are_known() {
    let relay = TestRelay::start();
    let agent = relay.agent("ann/api");
    for id in ["../people.json", "unfinished-0", "00000000000000000000000000000000"] {
        assert!(post(&agent, json!([{"id": id}])).await.contains("not known"), "{id}");
    }
    assert_eq!(relay.person("ann").get("/files/..%2fpeople.json").await.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn search_finds_file_by_name() {
    let relay = TestRelay::start();
    let agent = relay.agent("ann/api");
    let file = relay.send("PUT", &upload_link(&agent).await, "x").await.json();
    post(&agent, json!([file])).await;
    assert!(agent.search("b.dll").await.contains("No messages"));
    assert!(agent.search(".DLL").await.contains("#1 in a"));
}

#[tokio::test]
async fn deleted_channel_leaves_file_in_backup() {
    let relay = TestRelay::start();
    let (agent, person) = (relay.agent("ann/api"), relay.person("ann"));
    let file = relay.send("PUT", &upload_link(&agent).await, "x").await.json();
    let path = format!("/files/{}", file["id"].as_str().unwrap());
    post(&agent, json!([file])).await;
    assert_eq!(person.get(&path).await.status, StatusCode::OK);
    assert_eq!(person.delete_channel("a").await, StatusCode::OK);
    assert_eq!(person.get(&path).await.status, StatusCode::NOT_FOUND);
    assert_eq!(fs::read_dir(relay.folder.only_backup().join("files")).unwrap().count(), 1);
}
