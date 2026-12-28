use super::test_relay::{TestAgent, TestRelay, link};
use axum::http::StatusCode;
use serde_json::{Value, json};

pub const PICTURE: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR\0\0\x03\xc0\0\0\x02\x58";
const MEGABYTE: usize = 1024 * 1024;

fn picture_with(more_bytes: usize) -> Vec<u8> {
    [PICTURE, &vec![0; more_bytes]].concat()
}

async fn post(agent: &TestAgent<'_>, images: Value) -> String {
    agent.tool("post_message", json!({"channel": "a", "images": images})).await
}

#[tokio::test]
async fn upload_takes_only_images_up_to_limit() {
    let relay = TestRelay::start();
    let upload = link(&relay.agent("ann/api").overview().await, "/images");
    let wrong_key = upload.replace("key=", "key=0");
    assert_eq!(relay.send("POST", &wrong_key, PICTURE).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(relay.send("POST", &upload, "<svg/>").await.status, StatusCode::BAD_REQUEST);
    assert_eq!(relay.send("POST", &upload, picture_with(5 * MEGABYTE)).await.status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(relay.send("POST", &upload, picture_with(4 * MEGABYTE)).await.status, StatusCode::OK);
}

#[tokio::test]
async fn image_goes_from_agent_to_agent_and_person() {
    let relay = TestRelay::start();
    let agent = relay.agent("ann/api");
    let image = relay.send("POST", &link(&agent.overview().await, "/images"), PICTURE).await.json();
    assert_eq!((&image["name"], &image["width"], &image["height"]), (&json!("NAME"), &json!(960), &json!(600)));
    assert!(post(&agent, json!([{"id": "../people.json"}])).await.contains("not known"));
    assert!(post(&agent, json!([])).await.contains("empty"));
    assert_eq!(post(&agent, json!([image])).await, "Posted as #1 in a.");

    let download = link(&relay.agent("ann/web").read().await, "/images");
    let downloaded = relay.get(&download).await;
    assert_eq!((downloaded.status, downloaded.bytes.as_slice()), (StatusCode::OK, PICTURE));
    let (without_key, _) = download.split_once('?').unwrap();
    assert_eq!(relay.get(without_key).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(relay.person("ann").get(without_key).await.status, StatusCode::OK);
}
