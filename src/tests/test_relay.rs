use super::test_folder::TestFolder;
use crate::files::Files;
use crate::relay::Relay;
use crate::web::router;
use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use axum::response::Response;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::sync::Arc;
use tower::ServiceExt;

pub const ADDRESS: &str = "127.0.0.1:7080";
pub const LARGEST_FILE: usize = 1 << 20;

pub struct TestRelay {
    pub folder: TestFolder,
    pub router: Router,
    relay: Arc<Relay>,
    tokens: RefCell<BTreeMap<String, String>>,
}

pub struct TestAgent<'a> {
    relay: &'a TestRelay,
    token: String,
    name: String,
}

pub struct TestPerson<'a> {
    relay: &'a TestRelay,
    pub token: String,
}

pub struct TestResponse {
    pub status: StatusCode,
    pub bytes: Vec<u8>,
}

pub struct TestEvents(Body);

pub fn link(text: &str, path: &str) -> String {
    let beginning = format!("\"http://{ADDRESS}{path}");
    let (_, rest) = text.split_once(&beginning).unwrap_or_else(|| panic!("no link to {path} in {text}"));
    format!("{path}{}", rest.split_once('"').unwrap().0)
}

impl TestRelay {
    pub fn start() -> Self {
        Self::start_in(TestFolder::new(), RefCell::default())
    }

    pub fn start_again(self) -> Self {
        drop((self.router, self.relay));
        Self::start_in(self.folder, self.tokens)
    }

    fn start_in(folder: TestFolder, tokens: RefCell<BTreeMap<String, String>>) -> Self {
        let mut relay = Relay::open(&folder).unwrap();
        relay.files = Files::with_limit(&folder, LARGEST_FILE as u64);
        let relay = Arc::new(relay);
        Self { folder, router: router(relay.clone()), relay, tokens }
    }

    pub fn stop(&self) {
        self.relay.store.close();
    }

    pub fn give_new_token(&self, person: &str) -> String {
        let token = self.relay.people.add(person).unwrap();
        self.tokens.borrow_mut().insert(person.to_owned(), token.clone());
        token
    }

    pub fn remove_person(&self, person: &str) {
        assert!(self.relay.people.remove(person).unwrap());
    }

    fn token(&self, person: &str) -> String {
        let known = self.tokens.borrow().get(person).cloned();
        known.unwrap_or_else(|| self.give_new_token(person))
    }

    pub fn agent(&self, name: &str) -> TestAgent<'_> {
        let (person, agent) = name.split_once('/').unwrap();
        self.agent_with_token(&self.token(person), agent)
    }

    pub fn agent_with_token(&self, token: &str, name: &str) -> TestAgent<'_> {
        TestAgent { relay: self, token: token.to_owned(), name: name.to_owned() }
    }

    pub fn person(&self, name: &str) -> TestPerson<'_> {
        TestPerson { relay: self, token: self.token(name) }
    }

    pub async fn respond(&self, request: Request<Body>) -> Response {
        self.router.clone().oneshot(request).await.unwrap()
    }

    async fn whole_response(&self, request: Request<Body>) -> TestResponse {
        let response = self.respond(request).await;
        let status = response.status();
        TestResponse { status, bytes: response.into_body().collect().await.unwrap().to_bytes().to_vec() }
    }

    pub async fn send(&self, method: &str, path: &str, body: impl Into<Body>) -> TestResponse {
        self.whole_response(Request::builder().method(method).uri(path).body(body.into()).unwrap()).await
    }

    pub async fn get(&self, path: &str) -> TestResponse {
        self.send("GET", path, Body::empty()).await
    }
}

impl TestAgent<'_> {
    pub async fn send(&self, method: &str, path: &str, body: impl Into<Body>) -> TestResponse {
        let request = Request::builder()
            .method(method)
            .uri(path)
            .header(header::AUTHORIZATION, format!("Bearer {}", self.token))
            .header("x-agent-name", &self.name)
            .header(header::CONTENT_TYPE, "application/json");
        self.relay.whole_response(request.body(body.into()).unwrap()).await
    }

    pub async fn call(&self, request: Value) -> TestResponse {
        self.send("POST", "/mcp", request.to_string()).await
    }

    pub async fn tool(&self, name: &str, arguments: Value) -> String {
        let parameters = json!({"name": name, "arguments": arguments});
        let request = json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": parameters});
        self.call(request).await.json()["result"]["content"][0]["text"].as_str().unwrap().to_owned()
    }

    pub async fn overview(&self) -> String {
        self.tool("overview", json!({})).await
    }

    pub async fn post(&self, channel: &str, text: &str) -> String {
        self.tool("post_message", json!({"channel": channel, "text": text})).await
    }

    pub async fn answer(&self, id: u64, channel: &str, text: &str) -> String {
        self.tool("post_message", json!({"channel": channel, "text": text, "reply_to": id})).await
    }

    pub async fn read(&self) -> String {
        self.tool("read_new_messages", json!({})).await
    }

    pub async fn wait_and_read(&self) -> String {
        self.tool("read_new_messages", json!({"wait_seconds": 20})).await
    }

    pub async fn search(&self, words: &str) -> String {
        self.tool("read_history", json!({"search": words})).await
    }

    pub async fn listen(&self) -> Option<String> {
        let response = self.relay.get(&link(&self.overview().await, "/wait")).await;
        match response.status {
            StatusCode::OK => Some(response.text()),
            StatusCode::SERVICE_UNAVAILABLE if response.bytes.is_empty() => None,
            status => panic!("{status}: {}", response.text()),
        }
    }
}

impl TestPerson<'_> {
    fn request(&self, method: &str, path: &str, body: Body) -> Request<Body> {
        let request = Request::builder().method(method).uri(path);
        let request = request.header(header::COOKIE, format!("agent-relay={}", self.token));
        request.header(header::CONTENT_TYPE, "application/json").body(body).unwrap()
    }

    pub async fn send(&self, method: &str, path: &str, body: impl Into<Body>) -> TestResponse {
        self.relay.whole_response(self.request(method, path, body.into())).await
    }

    pub async fn get(&self, path: &str) -> TestResponse {
        self.send("GET", path, Body::empty()).await
    }

    pub async fn judge(&self, message: u64, verdict: &str) -> StatusCode {
        self.send("POST", "/api/verdicts", json!({"message": message, "verdict": verdict}).to_string()).await.status
    }

    pub async fn delete_channel(&self, name: &str) -> StatusCode {
        self.send("DELETE", &format!("/api/channels/{name}"), Body::empty()).await.status
    }

    pub async fn events_after(&self, id: u64) -> TestEvents {
        let request = self.request("GET", &format!("/api/events?after={id}"), Body::empty());
        TestEvents(self.relay.respond(request).await.into_body())
    }
}

impl TestResponse {
    pub fn text(&self) -> String {
        String::from_utf8(self.bytes.clone()).unwrap()
    }

    pub fn json(&self) -> Value {
        serde_json::from_slice(&self.bytes).unwrap_or_else(|_| panic!("{}: {}", self.status, self.text()))
    }
}

impl TestEvents {
    pub async fn next(&mut self) -> Option<String> {
        loop {
            let event = self.0.frame().await?.unwrap().into_data().unwrap();
            if !event.starts_with(b"retry") {
                return Some(String::from_utf8(event.to_vec()).unwrap());
            }
        }
    }
}
