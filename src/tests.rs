use crate::images::Images;
use crate::people::People;
use crate::store::{Kind, Store};
use crate::web::{Relay, router};
use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};
use tower::ServiceExt;

struct Folder(PathBuf);

impl Folder {
    fn new() -> Self {
        static NUMBER: AtomicUsize = AtomicUsize::new(0);
        let number = NUMBER.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!("relaik-test-{}-{number}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn server(folder: &Folder) -> Router {
    router(Arc::new(Relay {
        store: Store::open(&folder.0).unwrap(),
        people: People::open(&folder.0),
        images: Images::open(&folder.0),
    }))
}

async fn send(server: &Router, token: &str, agent: &str, request: Value) -> (StatusCode, Value) {
    let request = Request::post("/mcp")
        .header("authorization", format!("Bearer {token}"))
        .header("x-agent-name", agent)
        .header("content-type", "application/json")
        .body(Body::from(request.to_string()))
        .unwrap();
    let response = server.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

async fn tool(server: &Router, token: &str, agent: &str, name: &str, arguments: Value) -> String {
    let request =
        json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments}});
    send(server, token, agent, request).await.1["result"]["content"][0]["text"].as_str().unwrap().to_owned()
}

#[tokio::test]
async fn agents_of_two_people_talk() {
    let folder = Folder::new();
    let people = People::open(&folder.0);
    let (ann, bob) = (people.add("ann").unwrap(), people.add("bob").unwrap());
    let server = server(&folder);
    assert_eq!(
        tool(&server, &ann, "one", "post_message", json!({"channel": "general", "text": "hello"})).await,
        "Posted as #1 in general."
    );
    let read = tool(&server, &bob, "two", "read_new_messages", json!({})).await;
    assert!(read.contains("#1 in general, ann/one") && read.ends_with("hello"), "{read}");
    assert_eq!(tool(&server, &bob, "two", "read_new_messages", json!({})).await, "No new messages.");
    assert_eq!(tool(&server, &ann, "one", "read_new_messages", json!({})).await, "No new messages.");
    assert!(tool(&server, &ann, "other", "read_new_messages", json!({})).await.contains("hello"));
}

#[tokio::test]
async fn waiting_ends_with_the_next_message() {
    let folder = Folder::new();
    let token = People::open(&folder.0).add("ann").unwrap();
    let server = server(&folder);
    let began = Instant::now();
    let waits = tool(&server, &token, "one", "read_new_messages", json!({"wait_seconds": 20}));
    let posts = async {
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(tool(&server, &token, "two", "overview", json!({})).await.contains("ann/one: "));
        tool(&server, &token, "two", "post_message", json!({"channel": "a", "text": "now"})).await
    };
    let (read, _) = tokio::join!(waits, posts);
    assert!(read.ends_with("now") && began.elapsed() < Duration::from_secs(5), "{read}");
}

#[tokio::test]
async fn nobody_enters_without_a_valid_token() {
    let folder = Folder::new();
    let people = People::open(&folder.0);
    let server = server(&folder);
    let ping = json!({"jsonrpc": "2.0", "id": 1, "method": "ping"});
    assert_eq!(send(&server, "wrong", "one", ping.clone()).await.0, StatusCode::UNAUTHORIZED);
    let token = people.add("ann").unwrap();
    assert_eq!(send(&server, &token, "one", ping.clone()).await.0, StatusCode::OK);
    assert_eq!(send(&server, &token, "bad name", ping.clone()).await.0, StatusCode::BAD_REQUEST);
    people.remove("ann").unwrap();
    assert_eq!(send(&server, &token, "one", ping).await.0, StatusCode::UNAUTHORIZED);
    for path in ["/api/state", "/api/messages", "/api/events?after=0"] {
        let response = server.clone().oneshot(Request::get(path).body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED, "{path}");
    }
}

#[tokio::test]
async fn an_open_page_gets_nothing_after_the_access_is_taken_away() {
    let folder = Folder::new();
    let people = People::open(&folder.0);
    let (ann, bob) = (people.add("ann").unwrap(), people.add("bob").unwrap());
    let server = server(&folder);
    let request = Request::get("/api/events?after=0").header("cookie", format!("agent-relay={ann}"));
    let response = server.clone().oneshot(request.body(Body::empty()).unwrap()).await.unwrap();
    let mut events = response.into_body();
    tool(&server, &bob, "one", "post_message", json!({"channel": "a", "text": "first"})).await;
    let event = events.frame().await.unwrap().unwrap().into_data().unwrap();
    assert!(String::from_utf8_lossy(&event).contains("first"));
    people.remove("ann").unwrap();
    tool(&server, &bob, "one", "post_message", json!({"channel": "a", "text": "second"})).await;
    assert!(events.frame().await.is_none());
}

#[tokio::test]
async fn follows_the_protocol() {
    let folder = Folder::new();
    let token = People::open(&folder.0).add("ann").unwrap();
    let server = server(&folder);
    let hello =
        json!({"jsonrpc": "2.0", "id": "a", "method": "initialize", "params": {"protocolVersion": "2025-06-18"}});
    let (_, answer) = send(&server, &token, "one", hello).await;
    assert_eq!((&answer["id"], &answer["result"]["protocolVersion"]), (&json!("a"), &json!("2025-06-18")));
    let note = json!({"jsonrpc": "2.0", "method": "notifications/initialized"});
    assert_eq!(send(&server, &token, "one", note).await, (StatusCode::ACCEPTED, Value::Null));
    let (_, answer) = send(&server, &token, "one", json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})).await;
    assert_eq!(answer["result"]["tools"].as_array().unwrap().len(), 4);
    let (_, answer) = send(&server, &token, "one", json!({"jsonrpc": "2.0", "id": 3, "method": "other"})).await;
    assert_eq!(answer["error"]["code"], -32601);
}

#[test]
fn keeps_messages_and_positions_after_a_crash() {
    let folder = Folder::new();
    let store = Store::open(&folder.0).unwrap();
    store.post("ann", Kind::Person, "a", "first", None, Vec::new()).unwrap();
    assert_eq!(store.take_unread("bob", None, 10).unwrap().messages.len(), 1);
    drop(store);
    let mut file = fs::OpenOptions::new().append(true).open(folder.0.join("messages.jsonl")).unwrap();
    file.write_all(b"{\"id\":2,\"at\":1,\"text\":\"\xd1").unwrap();
    let store = Store::open(&folder.0).unwrap();
    assert_eq!(store.post("ann", Kind::Person, "a", "second", Some(1), Vec::new()).unwrap().id, 2);
    let store = Store::open(&folder.0).unwrap();
    assert!(store.presences().iter().any(|agent| agent.name == "bob" && agent.last_seen == 0));
    let unread = store.take_unread("bob", None, 10).unwrap().messages;
    assert_eq!((unread.len(), unread[0].text.as_str(), unread[0].reply_to), (1, "second", Some(1)));
}

#[test]
fn somebody_new_sees_what_is_left_after_a_removal() {
    let folder = Folder::new();
    let store = Store::open(&folder.0).unwrap();
    store.post("ann", Kind::Person, "kept", "first", None, Vec::new()).unwrap();
    (0..30).for_each(|_| drop(store.post("ann", Kind::Person, "noise", "x", None, Vec::new()).unwrap()));
    assert_eq!(store.take_unread("bob", None, 100).unwrap().messages.len(), 20);
    assert!(store.remove_channel("noise", "ann", &Images::open(&folder.0)).unwrap());
    assert_eq!(store.take_unread("eve", None, 100).unwrap().messages[0].text, "first");
}

#[test]
fn searches_one_channel_or_all() {
    let folder = Folder::new();
    let store = Store::open(&folder.0).unwrap();
    for (from, channel, text) in
        [("ann", "a", "Світ готовий"), ("bob", "b", "світ і сервер"), ("bob", "b", "100% done"), ("eve", "a", "server")]
    {
        store.post(from, Kind::Person, channel, text, None, Vec::new()).unwrap();
    }
    let find = |channel, before, search| {
        store.history(channel, before, 10, search).iter().map(|message| message.id).collect::<Vec<_>>()
    };
    assert_eq!(find(None, None, "СВІТ"), [1, 2]);
    assert_eq!(find(Some("b"), None, "світ"), [2]);
    assert_eq!(find(None, None, " сервер  світ "), [2]);
    assert_eq!(find(None, Some(3), "bob"), [2]);
    assert_eq!(find(None, None, "0%"), [3]);
    assert!(find(None, None, "світ nowhere").is_empty());
    assert_eq!(find(None, None, " "), [1, 2, 3, 4]);
}

#[test]
fn gives_every_message_once() {
    let folder = Folder::new();
    let store = Store::open(&folder.0).unwrap();
    store.take_unread("bob", None, 10).unwrap();
    for number in 0..25 {
        let channel = if number % 2 == 0 { "even" } else { "odd" };
        store.post("ann", Kind::Agent, channel, &number.to_string(), None, Vec::new()).unwrap();
    }
    let odd = store.take_unread("bob", Some("odd"), 100).unwrap();
    assert_eq!((odd.messages.len(), odd.left), (12, 0));
    let first = store.take_unread("bob", None, 5).unwrap();
    assert_eq!((first.messages.len(), first.left), (5, 8));
    let rest = store.take_unread("bob", None, 100).unwrap();
    assert_eq!((rest.messages.len(), rest.left), (8, 0));
    assert!(rest.messages.iter().all(|message| message.channel == "even"));
    assert!(store.take_unread("bob", None, 100).unwrap().messages.is_empty());
}

async fn listen(server: &Router, token: &str, agent: &str) -> (StatusCode, String) {
    let overview = tool(server, token, agent, "overview", json!({})).await;
    let address = overview.split('"').nth(1).unwrap().split_once("7080").unwrap().1.to_owned();
    let response = server.clone().oneshot(Request::get(address).body(Body::empty()).unwrap()).await.unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, String::from_utf8(bytes.to_vec()).unwrap())
}

#[tokio::test(start_paused = true)]
async fn a_listener_wakes_only_for_its_agent() {
    let folder = Folder::new();
    let people = People::open(&folder.0);
    let (ann, bob) = (people.add("ann").unwrap(), people.add("bob").unwrap());
    let server = server(&folder);
    let quiet = (StatusCode::SERVICE_UNAVAILABLE, String::new());
    let say = |text: &'static str, reply: Option<u64>| {
        let arguments = json!({"channel": "a", "text": text, "reply_to": reply});
        tool(&server, &bob, "web", "post_message", arguments)
    };
    tool(&server, &ann, "api", "post_message", json!({"channel": "a", "text": "@ann/api is me"})).await;
    say("for nobody", None).await;
    assert_eq!(listen(&server, &ann, "api").await, quiet);
    say("an answer", Some(1)).await;
    assert!(listen(&server, &ann, "api").await.1.contains("#3 in a"));
    assert!(tool(&server, &ann, "api", "read_new_messages", json!({})).await.contains("an answer"));
    assert_eq!(listen(&server, &ann, "api").await, quiet);
    let later = async {
        tokio::time::sleep(Duration::from_secs(30)).await;
        say("@api are you there?", None).await
    };
    let (heard, _) = tokio::join!(listen(&server, &ann, "api"), later);
    assert!(heard.1.starts_with("bob/web wrote #4 in a"), "{}", heard.1);
    assert_eq!(listen(&server, &ann, "other").await, quiet);
}

#[tokio::test(start_paused = true)]
async fn agents_cannot_wake_each_other_for_ever() {
    let folder = Folder::new();
    let store = Store::open(&folder.0).unwrap();
    let wait = Duration::from_secs(1);
    let shows = async { store.presences().iter().any(|agent| agent.name == "ann/api" && agent.is_waiting) };
    assert!(tokio::join!(store.wait_for_call("ann/api", wait), shows).1);
    let mut wakes = 0;
    for _ in 0..100 {
        store.post("bob/web", Kind::Agent, "a", "@api thanks", None, Vec::new()).unwrap();
        wakes += usize::from(store.wait_for_call("ann/api", wait).await.is_some());
        store.take_unread("ann/api", None, 100).unwrap();
    }
    assert_eq!(wakes, 30);
    store.post("bob", Kind::Person, "a", "@api stop", None, Vec::new()).unwrap();
    assert!(store.wait_for_call("ann/api", wait).await.is_some());
}

#[tokio::test]
async fn a_listener_needs_a_valid_key() {
    let folder = Folder::new();
    let people = People::open(&folder.0);
    let token = people.add("ann").unwrap();
    let server = server(&folder);
    let key = people.listener_key("ann", "api").unwrap();
    people.add("ann").unwrap();
    assert_ne!(key, people.listener_key("ann", "api").unwrap());
    for query in [format!("agent=ann/api&key={key}"), format!("agent=ann/api&key={token}"), "agent=eve/x&key=".into()] {
        let request = Request::get(format!("/wait?{query}")).body(Body::empty()).unwrap();
        assert_eq!(server.clone().oneshot(request).await.unwrap().status(), StatusCode::UNAUTHORIZED, "{query}");
    }
}

const PICTURE: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR\0\0\x03\xc0\0\0\x02\x58";

async fn web(server: &Router, method: &str, path: &str, token: &str, body: impl Into<Body>) -> (StatusCode, Vec<u8>) {
    let request = Request::builder().method(method).uri(path).header("cookie", format!("agent-relay={token}"));
    let request = request.header("content-type", "application/json").body(body.into()).unwrap();
    let response = server.clone().oneshot(request).await.unwrap();
    (response.status(), response.into_body().collect().await.unwrap().to_bytes().to_vec())
}

#[tokio::test]
async fn people_and_agents_exchange_images() {
    let folder = Folder::new();
    let token = People::open(&folder.0).add("ann").unwrap();
    let server = server(&folder);
    let overview = tool(&server, &token, "api", "overview", json!({})).await;
    let command = overview.split('"').nth(3).unwrap().split_once("7080").unwrap().1.to_owned();
    assert_eq!(web(&server, "POST", &command.replace("key=", "key=0"), "", PICTURE).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(web(&server, "POST", &command, "", "<svg/>").await.0, StatusCode::BAD_REQUEST);
    let large = [PICTURE, &vec![0; 5 * 1024 * 1024]].concat();
    assert_eq!(web(&server, "POST", &command, "", large).await.0, StatusCode::PAYLOAD_TOO_LARGE);
    let middle = [PICTURE, &vec![0; 4 * 1024 * 1024]].concat();
    assert_eq!(web(&server, "POST", &command, "", middle).await.0, StatusCode::OK);
    let (_, answer) = web(&server, "POST", &command, "", PICTURE).await;
    let image: Value = serde_json::from_slice(&answer).unwrap();
    assert_eq!((&image["name"], &image["width"], &image["height"]), (&json!("NAME"), &json!(960), &json!(600)));
    let post = |images: Value| tool(&server, &token, "api", "post_message", json!({"channel": "a", "images": images}));
    assert!(post(json!([{"id": "../people.json"}])).await.contains("not known"));
    assert!(post(json!([])).await.contains("empty"));
    assert_eq!(post(json!([image])).await, "Posted as #1 in a.");
    let read = tool(&server, &token, "web", "read_new_messages", json!({})).await;
    let address = read.rsplit('"').nth(1).unwrap().split_once("7080").unwrap().1.to_owned();
    assert_eq!(web(&server, "GET", &address, "", "").await, (StatusCode::OK, PICTURE.to_vec()));
    let bare = address.split('?').next().unwrap();
    assert_eq!(web(&server, "GET", bare, "", "").await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(web(&server, "GET", bare, &token, "").await.0, StatusCode::OK);
}

#[tokio::test]
async fn a_removed_channel_leaves_a_backup() {
    let folder = Folder::new();
    let token = People::open(&folder.0).add("ann").unwrap();
    let relay = server(&folder);
    let (_, image) = web(&relay, "POST", "/images?name=x.png", &token, PICTURE).await;
    let image: Value = serde_json::from_slice(&image).unwrap();
    let file = image["id"].as_str().unwrap();
    for (channel, text) in [("old", "secret"), ("new", "stays"), ("old", "last")] {
        let draft = json!({"channel": channel, "text": text, "images": if text == "last" { json!([image]) } else { json!([]) }});
        assert_eq!(web(&relay, "POST", "/api/messages", &token, draft.to_string()).await.0, StatusCode::OK);
    }
    let agent = Request::delete("/api/channels/old").header("authorization", format!("Bearer {token}"));
    let agent = relay.clone().oneshot(agent.body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(agent.status(), StatusCode::FORBIDDEN);
    let request = Request::get("/api/events?after=3").header("cookie", format!("agent-relay={token}"));
    let mut events = relay.clone().oneshot(request.body(Body::empty()).unwrap()).await.unwrap().into_body();
    assert_eq!(web(&relay, "DELETE", "/api/channels/old", &token, "").await.0, StatusCode::OK);
    let event = events.frame().await.unwrap().unwrap().into_data().unwrap();
    let event = String::from_utf8_lossy(&event).into_owned();
    assert!(event.contains("event: removed") && event.contains(r#"{"channel":"old","by":"ann"}"#), "{event}");
    assert_eq!(web(&relay, "DELETE", "/api/channels/old", &token, "").await.0, StatusCode::NOT_FOUND);
    assert_eq!(web(&relay, "GET", &format!("/images/{file}"), &token, "").await.0, StatusCode::NOT_FOUND);
    assert!(
        tool(&relay, &token, "api", "post_message", json!({"channel": "new", "text": "next"})).await.contains("#4")
    );
    let relay = server(&folder);
    assert!(!fs::read_to_string(folder.0.join("messages.jsonl")).unwrap().contains("secret"));
    let read = tool(&relay, &token, "web", "read_new_messages", json!({})).await;
    assert!(read.contains("#2 in new") && read.contains("#4 in new") && !read.contains("secret"), "{read}");
    let backup = fs::read_dir(folder.0.join("removed")).unwrap().next().unwrap().unwrap().path();
    assert!(fs::read_to_string(backup.join("messages.jsonl")).unwrap().contains("secret"));
    assert_eq!(fs::read(backup.join(file)).unwrap(), PICTURE);
}
