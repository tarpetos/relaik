use crate::files::Files;
use crate::images::Images;
use crate::people::People;
use crate::relay::Relay;
use crate::store::{Extras, Kind, Part, Store};
use crate::web::router;
use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::middleware::{Next, from_fn};
use axum::response::IntoResponse;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::process::Command;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};
use tokio::net::TcpListener;
use tokio::task::spawn_blocking;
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
    let mut relay = Relay::open(&folder.0).unwrap();
    relay.files = Files::with_limit(&folder.0, 1 << 20);
    router(Arc::new(relay))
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

async fn next_event(events: &mut Body) -> Vec<u8> {
    loop {
        let event = events.frame().await.unwrap().unwrap().into_data().unwrap().to_vec();
        if !event.starts_with(b"retry") {
            return event;
        }
    }
}

async fn tool(server: &Router, token: &str, agent: &str, name: &str, arguments: Value) -> String {
    let request =
        json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments}});
    send(server, token, agent, request).await.1["result"]["content"][0]["text"].as_str().unwrap().to_owned()
}

#[tokio::test]
async fn two_people_exchange_messages_through_agents() {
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
async fn waiting_ends_with_next_message() {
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
async fn nobody_enters_without_valid_token() {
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
async fn page_comes_whole_without_token() {
    let folder = Folder::new();
    let server = server(&folder);
    let mut paths = vec!["/".to_owned()];
    let mut seen = 0;
    while let Some(path) = paths.get(seen).cloned() {
        seen += 1;
        let response = server.clone().oneshot(Request::get(&path).body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK, "{path}");
        let header = |name| response.headers()[name].to_str().unwrap().to_owned();
        let (kind, cache) = match path.rsplit('.').next() {
            Some("js") => ("text/javascript", "immutable"),
            Some("css") => ("text/css", "immutable"),
            Some("svg") => ("image/svg+xml", "immutable"),
            _ => ("text/html", "no-cache"),
        };
        assert!(header("content-type").starts_with(kind) && header("cache-control").ends_with(cache), "{path}");
        assert!(!header("content-security-policy").contains("unsafe"), "{path}");
        let content = response.into_body().collect().await.unwrap().to_bytes();
        let (folder, _) = path.rsplit_once('/').unwrap();
        for part in str::from_utf8(&content).unwrap().split(['"', '#']) {
            let found = match part.split_once('/') {
                Some((".", name)) if name.ends_with(".js") => format!("{folder}/{name}"),
                Some(("..", name)) if name.ends_with(".js") => {
                    format!("{}/{name}", folder.rsplit_once('/').unwrap().0)
                }
                _ if part.starts_with("/page/") => part.to_owned(),
                _ => continue,
            };
            if !paths.contains(&found) {
                paths.push(found);
            }
        }
    }
    let files = ["", "components", "shared"].map(|name| fs::read_dir(format!("src/page/{name}")).unwrap());
    for file in files.into_iter().flatten().map(|file| file.unwrap().path()) {
        let name = file.strip_prefix("src/page").unwrap().to_str().unwrap();
        if name.contains('.') && name != "index.html" {
            assert!(paths.iter().any(|path| path.ends_with(&format!("/{name}"))), "{name}");
        }
    }
}

#[tokio::test]
async fn open_page_gets_nothing_after_access_ends() {
    let folder = Folder::new();
    let people = People::open(&folder.0);
    let (ann, bob) = (people.add("ann").unwrap(), people.add("bob").unwrap());
    let server = server(&folder);
    let request = Request::get("/api/events?after=0").header("cookie", format!("agent-relay={ann}"));
    let response = server.clone().oneshot(request.body(Body::empty()).unwrap()).await.unwrap();
    let mut events = response.into_body();
    tool(&server, &bob, "one", "post_message", json!({"channel": "a", "text": "first"})).await;
    let event = next_event(&mut events).await;
    assert!(String::from_utf8_lossy(&event).contains("first"));
    people.remove("ann").unwrap();
    tool(&server, &bob, "one", "post_message", json!({"channel": "a", "text": "second"})).await;
    assert!(events.frame().await.is_none());
}

#[tokio::test]
async fn follows_protocol() {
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
fn keeps_messages_and_positions_after_crash() {
    let folder = Folder::new();
    let store = Store::open(&folder.0).unwrap();
    store.post("ann", Kind::Person, "a", "first", None, Extras::default()).unwrap();
    assert_eq!(store.take_unread("bob", None, 10).unwrap().messages.len(), 1);
    drop(store);
    let mut file = fs::OpenOptions::new().append(true).open(folder.0.join("messages.jsonl")).unwrap();
    file.write_all(b"{\"id\":2,\"at\":1,\"text\":\"\xd1").unwrap();
    let store = Store::open(&folder.0).unwrap();
    assert_eq!(store.post("ann", Kind::Person, "a", "second", Some(1), Extras::default()).unwrap().id, 2);
    let store = Store::open(&folder.0).unwrap();
    assert!(store.presences().iter().any(|agent| agent.name == "bob" && agent.last_seen == 0));
    let unread = store.take_unread("bob", None, 10).unwrap().messages;
    assert_eq!((unread.len(), unread[0].text.as_str(), unread[0].reply_to), (1, "second", Some(1)));
}

#[test]
fn somebody_new_sees_what_removal_left() {
    let folder = Folder::new();
    let store = Store::open(&folder.0).unwrap();
    store.post("ann", Kind::Person, "kept", "first", None, Extras::default()).unwrap();
    (0..30).for_each(|_| drop(store.post("ann", Kind::Person, "noise", "x", None, Extras::default()).unwrap()));
    assert_eq!(store.take_unread("bob", None, 100).unwrap().messages.len(), 20);
    let split = store.split("noise").unwrap().unwrap();
    store.remove(split, "ann", &Images::open(&folder.0), &Files::open(&folder.0)).unwrap();
    assert_eq!(store.take_unread("eve", None, 100).unwrap().messages[0].text, "first");
}

#[test]
fn removal_keeps_messages_that_come_meanwhile() {
    let folder = Folder::new();
    let store = Store::open(&folder.0).unwrap();
    let post = |channel, text| store.post("ann", Kind::Person, channel, text, None, Extras::default()).unwrap().id;
    for (channel, text) in [("kept", "first"), ("old", "second")] {
        post(channel, text);
    }
    assert!(store.split("unknown").unwrap().is_none());
    let split = store.split("old").unwrap().unwrap();
    for (channel, text) in [("kept", "third"), ("old", "fourth")] {
        post(channel, text);
    }
    store.remove(split, "ann", &Images::open(&folder.0), &Files::open(&folder.0)).unwrap();
    assert_eq!(post("kept", "fifth"), 5);
    let texts = |store: &Store| {
        store.history(None, Part::Newest, 10, "").iter().map(|message| message.text.clone()).collect::<Vec<_>>()
    };
    assert_eq!(texts(&store), ["first", "third", "fifth"]);
    assert_eq!(texts(&Store::open(&folder.0).unwrap()), ["first", "third", "fifth"]);
    let backup = fs::read_dir(folder.0.join("removed")).unwrap().next().unwrap().unwrap().path();
    let backup = fs::read_to_string(backup.join("messages.jsonl")).unwrap();
    assert_eq!(backup.lines().count(), 2);
    assert!(backup.contains("second") && backup.contains("fourth"));
}

#[test]
fn searches_one_channel_or_all() {
    let folder = Folder::new();
    let store = Store::open(&folder.0).unwrap();
    for (from, channel, text) in
        [("ann", "a", "Світ готовий"), ("bob", "b", "світ і сервер"), ("bob", "b", "100% done"), ("eve", "a", "server")]
    {
        store.post(from, Kind::Person, channel, text, None, Extras::default()).unwrap();
    }
    let part_of = |channel, part, limit, search| {
        store.history(channel, part, limit, search).iter().map(|message| message.id).collect::<Vec<_>>()
    };
    let find =
        |channel, before: Option<u64>, search| part_of(channel, before.map_or(Part::Newest, Part::Before), 10, search);
    assert_eq!(find(None, None, "СВІТ"), [1, 2]);
    assert_eq!(find(Some("b"), None, "світ"), [2]);
    assert_eq!(find(None, None, " сервер  світ "), [2]);
    assert_eq!(find(None, Some(3), "bob"), [2]);
    assert_eq!(find(None, None, "0%"), [3]);
    assert!(find(None, None, "світ nowhere").is_empty());
    assert_eq!(find(None, None, " "), [1, 2, 3, 4]);
    assert_eq!(part_of(None, Part::After(1), 2, ""), [2, 3]);
    assert_eq!(part_of(Some("a"), Part::After(1), 10, ""), [4]);
    assert!(part_of(None, Part::After(99), 10, "").is_empty());
}

#[test]
fn gives_every_message_once() {
    let folder = Folder::new();
    let store = Store::open(&folder.0).unwrap();
    store.take_unread("bob", None, 10).unwrap();
    for number in 0..25 {
        let channel = if number % 2 == 0 { "even" } else { "odd" };
        store.post("ann", Kind::Agent, channel, &number.to_string(), None, Extras::default()).unwrap();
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
async fn listener_wakes_only_for_its_agent() {
    let folder = Folder::new();
    let people = People::open(&folder.0);
    let (ann, bob) = (people.add("ann").unwrap(), people.add("bob").unwrap());
    let server = server(&folder);
    let quiet = (StatusCode::SERVICE_UNAVAILABLE, String::new());
    let say = |text: &'static str, answered: Option<u64>| {
        let arguments = json!({"channel": "a", "text": text, "reply_to": answered});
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
        store.post("bob/web", Kind::Agent, "a", "@api thanks", None, Extras::default()).unwrap();
        wakes += usize::from(store.wait_for_call("ann/api", wait).await.is_some());
        store.take_unread("ann/api", None, 100).unwrap();
    }
    assert_eq!(wakes, 30);
    store.post("bob", Kind::Person, "a", "@api stop", None, Extras::default()).unwrap();
    assert!(store.wait_for_call("ann/api", wait).await.is_some());
}

#[tokio::test]
async fn listener_needs_valid_key() {
    let folder = Folder::new();
    let people = People::open(&folder.0);
    let token = people.add("ann").unwrap();
    let server = server(&folder);
    let key = people.listener_key("ann", "api").unwrap();
    people.add("ann").unwrap();
    assert_ne!(key, people.listener_key("ann", "api").unwrap());
    for query in [format!("agent=ann/api&key={key}"), format!("agent=ann/api&key={token}"), "agent=eve/x&key=".into()] {
        let request = Request::get(format!("/wait?{query}")).body(Body::empty()).unwrap();
        let response = server.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK, "{query}");
        let answer = response.into_body().collect().await.unwrap().to_bytes();
        assert!(answer.starts_with(b"This listener is not valid"), "{query}");
    }
}

#[tokio::test]
async fn listener_sleeps_through_error_page() {
    let folder = Folder::new();
    let people = People::open(&folder.0);
    let (ann, bob) = (people.add("ann").unwrap(), people.add("bob").unwrap());
    let relay = server(&folder);
    tool(&relay, &bob, "web", "post_message", json!({"channel": "a", "text": "@ann/api hello"})).await;
    let overview = tool(&relay, &ann, "api", "overview", json!({})).await;
    let command = overview.lines().find(|line| line.contains("/wait?")).unwrap();

    static ASKED: AtomicUsize = AtomicUsize::new(0);
    let tunnel =
        relay.layer(from_fn(async |request: Request<Body>, next: Next| match ASKED.fetch_add(1, Ordering::Relaxed) {
            0 => (StatusCode::NOT_FOUND, "<!DOCTYPE html>").into_response(),
            _ => next.run(request).await,
        }));
    let socket = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = socket.local_addr().unwrap().to_string();
    let command = command.replace("127.0.0.1:7080", &address);
    assert!(command.contains(&address), "{command}");
    tokio::spawn(async { axum::serve(socket, tunnel).await });

    let heard = spawn_blocking(|| Command::new("sh").arg("-c").arg(command).output()).await.unwrap().unwrap();
    let heard = String::from_utf8(heard.stdout).unwrap();
    assert!(heard.starts_with("bob/web wrote #1 in a"), "{heard}");
    assert_eq!(ASKED.load(Ordering::Relaxed), 2);
}

#[tokio::test(start_paused = true)]
async fn verdict_reaches_agent_that_wrote() {
    let folder = Folder::new();
    let people = People::open(&folder.0);
    let (ann, bob) = (people.add("ann").unwrap(), people.add("bob").unwrap());
    let relay = server(&folder);
    let quiet = (StatusCode::SERVICE_UNAVAILABLE, String::new());
    tool(&relay, &ann, "api", "post_message", json!({"channel": "a", "text": "Shall I\nmerge it?"})).await;
    tool(&relay, &ann, "web", "read_new_messages", json!({})).await;
    let give = |id: u64, verdict: &str| {
        web(&relay, "POST", "/api/verdicts", &bob, json!({"message": id, "verdict": verdict}).to_string())
    };
    let read = |agent: &'static str| tool(&relay, &ann, agent, "read_new_messages", json!({}));

    assert_eq!(give(1, "like").await.0, StatusCode::OK);
    assert_eq!(listen(&relay, &ann, "web").await, quiet);
    assert!(listen(&relay, &ann, "api").await.1.starts_with("bob gave a verdict on #1 in a"));
    let heard = read("api").await;
    assert!(heard.contains("👍 on #1, your message: \"Shall I merge it?\"\nThis means yes"), "{heard}");
    assert!(read("web").await.contains("👍 on #1, the message of ann/api"));
    assert_eq!(listen(&relay, &ann, "api").await, quiet);

    assert_eq!(give(1, "like").await.0, StatusCode::OK);
    assert_eq!(listen(&relay, &ann, "api").await, quiet);
    for verdict in ["withdrawn", "dislike"] {
        assert_eq!(give(1, verdict).await.0, StatusCode::OK);
    }
    let heard = read("api").await;
    assert!(heard.contains("👎 on #1") && heard.matches("Verdict in").count() == 1, "{heard}");
    assert!(!heard.contains("thinks otherwise"));
    let own = json!({"message": 1, "verdict": "like"}).to_string();
    assert_eq!(web(&relay, "POST", "/api/verdicts", &ann, own).await.0, StatusCode::OK);
    assert!(read("api").await.contains("Another person thinks otherwise"));
    for wrong in [0, 2, 99] {
        assert_eq!(give(wrong, "like").await.0, StatusCode::NOT_FOUND);
    }
    let agent = Request::post("/api/verdicts").header("authorization", format!("Bearer {ann}"));
    let agent = agent.header("content-type", "application/json").body(Body::from(r#"{"message":1,"verdict":"like"}"#));
    assert_eq!(relay.clone().oneshot(agent.unwrap()).await.unwrap().status(), StatusCode::FORBIDDEN);

    let relay = server(&folder);
    let (_, found) = web(&relay, "GET", "/api/messages", &bob, "").await;
    let found: Value = serde_json::from_slice(&found).unwrap();
    assert_eq!(
        (found.as_array().unwrap().len(), &found[0]["verdicts"]),
        (1, &json!({"ann": "like", "bob": "dislike"}))
    );
    let (_, state) = web(&relay, "GET", "/api/state", &bob, "").await;
    assert_eq!(serde_json::from_slice::<Value>(&state).unwrap()["channels"][0]["messages"], 1);
    assert!(
        tool(&relay, &ann, "api", "read_history", json!({}))
            .await
            .contains("merge it?\nVerdict: 👍 by ann\nVerdict: 👎 by bob")
    );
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
async fn removed_channel_leaves_backup() {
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
    let event = next_event(&mut events).await;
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

#[tokio::test]
async fn people_and_agents_exchange_files() {
    let folder = Folder::new();
    let token = People::open(&folder.0).add("ann").unwrap();
    let relay = server(&folder);
    let overview = tool(&relay, &token, "api", "overview", json!({})).await;
    let command = overview.split('"').nth(5).unwrap().split_once("7080").unwrap().1.replace("NAME", "a%20%22b%22.dll");
    assert_eq!(web(&relay, "PUT", &command.replace("key=", "key=0"), "", "x").await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(web(&relay, "PUT", &command, "", "").await.0, StatusCode::BAD_REQUEST);
    assert_eq!(web(&relay, "PUT", &command, "", vec![1; (1 << 20) + 1]).await.0, StatusCode::BAD_REQUEST);
    let content: Vec<u8> = (0..1u32 << 18).flat_map(u32::to_le_bytes).collect();
    let (status, answer) = web(&relay, "PUT", &command, "", content.clone()).await;
    let file: Value = serde_json::from_slice(&answer).unwrap();
    assert_eq!((status, &file["name"], &file["size"]), (StatusCode::OK, &json!("a \"b\".dll"), &json!(1 << 20)));
    let post = |files: Value| tool(&relay, &token, "api", "post_message", json!({"channel": "a", "files": files}));
    for id in ["../people.json", "unfinished-0", "00000000000000000000000000000000"] {
        assert!(post(json!([{"id": id}])).await.contains("not known"), "{id}");
    }
    assert_eq!(post(json!([file])).await, "Posted as #1 in a.");
    assert_eq!(fs::read_dir(folder.0.join("files")).unwrap().count(), 1);
    let read = tool(&relay, &token, "web", "read_new_messages", json!({})).await;
    assert!(read.contains("1.0 MB") && read.contains("-o a__b_.dll \"http"), "{read}");
    let address = read.rsplit('"').nth(1).unwrap().split_once("7080").unwrap().1.to_owned();
    assert_eq!(web(&relay, "GET", &address, "", "").await, (StatusCode::OK, content));
    let bare = address.split('?').next().unwrap();
    assert_eq!(web(&relay, "GET", bare, "", "").await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(web(&relay, "GET", "/files/..%2fpeople.json", &token, "").await.0, StatusCode::NOT_FOUND);
    assert!(tool(&relay, &token, "web", "read_history", json!({"search": "b.dll"})).await.contains("No messages"));
    assert!(tool(&relay, &token, "web", "read_history", json!({"search": ".DLL"})).await.contains("#1 in a"));
    assert_eq!(web(&relay, "DELETE", "/api/channels/a", &token, "").await.0, StatusCode::OK);
    assert_eq!(web(&relay, "GET", bare, &token, "").await.0, StatusCode::NOT_FOUND);
    let backup = fs::read_dir(folder.0.join("removed")).unwrap().next().unwrap().unwrap().path();
    assert_eq!(fs::read_dir(backup.join("files")).unwrap().count(), 1);
}

#[tokio::test]
async fn stop_ends_all_waiting() {
    let folder = Folder::new();
    let token = People::open(&folder.0).add("ann").unwrap();
    let relay = Arc::new(Relay::open(&folder.0).unwrap());
    let server = router(relay.clone());
    let began = Instant::now();
    let stops = async {
        tokio::time::sleep(Duration::from_millis(100)).await;
        relay.store.close();
    };
    let (listened, read, events, ()) = tokio::join!(
        listen(&server, &token, "api"),
        tool(&server, &token, "web", "read_new_messages", json!({"wait_seconds": 20})),
        web(&server, "GET", "/api/events?after=0", &token, ""),
        stops
    );
    assert_eq!((listened.0, read.as_str()), (StatusCode::SERVICE_UNAVAILABLE, "No new messages."));
    assert_eq!(String::from_utf8(events.1).unwrap(), "retry: 500\n\n");
    assert!(began.elapsed() < Duration::from_secs(5));
}
