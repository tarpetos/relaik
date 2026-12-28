use super::test_relay::TestRelay;
use axum::http::StatusCode;
use serde_json::json;

#[tokio::test]
async fn follows_protocol() {
    let relay = TestRelay::start();
    let agent = relay.agent("ann/one");
    let hello =
        json!({"jsonrpc": "2.0", "id": "a", "method": "initialize", "params": {"protocolVersion": "2025-06-18"}});
    let welcome = agent.call(hello).await.json();
    assert_eq!((&welcome["id"], &welcome["result"]["protocolVersion"]), (&json!("a"), &json!("2025-06-18")));
    let note = agent.call(json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).await;
    assert_eq!((note.status, note.text().as_str()), (StatusCode::ACCEPTED, ""));
    let tools = agent.call(json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})).await.json();
    assert_eq!(tools["result"]["tools"].as_array().unwrap().len(), 4);
    let unknown = agent.call(json!({"jsonrpc": "2.0", "id": 3, "method": "other"})).await.json();
    assert_eq!(unknown["error"]["code"], -32601);
}
