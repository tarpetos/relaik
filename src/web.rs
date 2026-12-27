use crate::mcp::{self, Agent};
use crate::people::{People, is_name};
use crate::store::{Kind, Message, Store};
use axum::extract::{DefaultBodyLimit, FromRequestParts, Query, State};
use axum::http::header::{AUTHORIZATION, CONTENT_SECURITY_POLICY, COOKIE, HOST, SET_COOKIE, X_CONTENT_TYPE_OPTIONS};
use axum::http::request::Parts;
use axum::http::{HeaderMap, StatusCode};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::stream;
use serde::Deserialize;
use serde_json::{Value, json};
use std::convert::Infallible;
use std::sync::Arc;
use std::time::Duration;

const COOKIE_NAME: &str = "agent-relay";
const COOKIE_SECONDS: u32 = 180 * 24 * 3600;
const LARGEST_BODY: usize = 128 * 1024;
/// Shorter than the time after which proxies give up.
const LISTENS: Duration = Duration::from_secs(90);
const PAGE: &str = include_str!("page.html");
const RULES: &str = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; \
    img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

pub struct Relay {
    pub store: Store,
    pub people: People,
}

type Shared = State<Arc<Relay>>;
type Failure = (StatusCode, String);

/// Somebody with a valid token, from the header of an agent or the cookie of the page.
struct Owner(String);

fn token_in(headers: &HeaderMap) -> Option<&str> {
    let bearer = headers.get(AUTHORIZATION).and_then(|value| value.to_str().ok()?.strip_prefix("Bearer "));
    let cookies = headers.get(COOKIE).and_then(|value| value.to_str().ok()).unwrap_or_default();
    let cookie = || cookies.split("; ").find_map(|pair| pair.strip_prefix(COOKIE_NAME)?.strip_prefix('='));
    bearer.or_else(cookie).map(str::trim)
}

impl FromRequestParts<Arc<Relay>> for Owner {
    type Rejection = Failure;

    async fn from_request_parts(parts: &mut Parts, relay: &Arc<Relay>) -> Result<Self, Failure> {
        let owner = token_in(&parts.headers).and_then(|token| relay.people.owner_of(token));
        owner.map(Owner).ok_or((StatusCode::UNAUTHORIZED, "The token is missing or wrong".into()))
    }
}

fn is_encrypted(headers: &HeaderMap) -> bool {
    headers.get("x-forwarded-proto").is_some_and(|scheme| scheme == "https")
}

fn wrong(problem: String) -> Failure {
    (StatusCode::BAD_REQUEST, problem)
}

async fn page() -> impl IntoResponse {
    ([(CONTENT_SECURITY_POLICY, RULES), (X_CONTENT_TYPE_OPTIONS, "nosniff")], Html(PAGE))
}

#[derive(Deserialize)]
struct Login {
    token: String,
}

async fn login(
    State(relay): Shared,
    headers: HeaderMap,
    Json(login): Json<Login>,
) -> Result<impl IntoResponse, Failure> {
    let token = login.token.trim();
    let owner = relay.people.owner_of(token).ok_or((StatusCode::UNAUTHORIZED, "This token is not known".to_owned()))?;
    let secure = if is_encrypted(&headers) { "; Secure" } else { "" };
    let cookie = format!("{COOKIE_NAME}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={COOKIE_SECONDS}{secure}");
    Ok(([(SET_COOKIE, cookie)], Json(json!({"name": owner}))))
}

async fn logout() -> impl IntoResponse {
    [(SET_COOKIE, format!("{COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0"))]
}

async fn state(State(relay): Shared, Owner(name): Owner) -> Json<Value> {
    Json(json!({"name": name, "channels": relay.store.channels(), "present": relay.store.presences()}))
}

#[derive(Deserialize)]
struct Part {
    channel: Option<String>,
    before: Option<u64>,
    limit: Option<usize>,
}

async fn messages(State(relay): Shared, _: Owner, Query(part): Query<Part>) -> Json<Vec<Message>> {
    Json(relay.store.history(part.channel.as_deref(), part.before, part.limit.unwrap_or(200).min(500)))
}

#[derive(Deserialize)]
struct Draft {
    channel: String,
    text: String,
    reply_to: Option<u64>,
}

async fn write(State(relay): Shared, Owner(name): Owner, Json(draft): Json<Draft>) -> Result<Json<Message>, Failure> {
    let channel = mcp::checked_channel(&draft.channel).map_err(wrong)?;
    let text = mcp::checked_text(&draft.text).map_err(wrong)?;
    let posted = relay.store.post(&name, Kind::Person, channel, text, draft.reply_to);
    posted.map(Json).map_err(|error| (StatusCode::INTERNAL_SERVER_ERROR, error.to_string()))
}

#[derive(Deserialize)]
struct Since {
    after: u64,
}

/// Sends every new message to an open page.
async fn events(State(relay): Shared, _: Owner, headers: HeaderMap, Query(since): Query<Since>) -> impl IntoResponse {
    let last = headers.get("last-event-id").and_then(|id| id.to_str().ok()?.parse().ok());
    let token = token_in(&headers).unwrap_or_default().to_owned();
    let start = (relay.store.newest(), last.unwrap_or(since.after), relay, token);
    let events = stream::unfold(start, |(mut newest, after, relay, token)| async move {
        loop {
            newest.borrow_and_update();
            let found = relay.store.after(after, 200);
            if let Some(last) = found.last().map(|message| message.id) {
                relay.people.owner_of(&token)?;
                let event = Event::default().id(last.to_string()).json_data(&found).ok()?;
                return Some((Ok::<_, Infallible>(event), (newest, last, relay, token)));
            }
            newest.changed().await.ok()?;
        }
    });
    ([("x-accel-buffering", "no")], Sse::new(events).keep_alive(KeepAlive::default()))
}

/// The command for an agent that waits in the background. curl asks again after every empty answer, until one comes.
fn listener(headers: &HeaderMap, name: &str, key: &str) -> String {
    let is_address = |host: &&str| host.chars().all(|c| c.is_ascii_alphanumeric() || "-.:[]".contains(c));
    let host = headers.get(HOST).and_then(|host| host.to_str().ok()).filter(is_address).unwrap_or("127.0.0.1:7080");
    let scheme = if is_encrypted(headers) { "https" } else { "http" };
    format!(
        "curl -s --max-time 120 --retry 1000000 --retry-delay 2 --retry-all-errors \
        \"{scheme}://{host}/wait?agent={name}&key={key}\""
    )
}

#[derive(Deserialize)]
struct Listener {
    agent: String,
    key: String,
}

/// Answers when somebody calls the agent. "Unavailable" without a text makes curl ask again.
async fn wait(State(relay): Shared, Query(listener): Query<Listener>) -> Response {
    let key = listener.agent.split_once('/').and_then(|(person, agent)| relay.people.listener_key(person, agent));
    if key.is_none_or(|key| key != listener.key) {
        return (StatusCode::UNAUTHORIZED, "This listener is not valid. Call overview for a new one.\n")
            .into_response();
    }
    match relay.store.wait_for_call(&listener.agent, LISTENS).await {
        Some(call) => format!(
            "{} wrote #{} in {} on the relay, and it is for you. Call read_new_messages, answer if there is something \
            to say, then start this listener again.\n",
            call.from, call.id, call.channel
        )
        .into_response(),
        None => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}

#[derive(Deserialize)]
struct Caller {
    agent: Option<String>,
}

async fn mcp(
    State(relay): Shared,
    Owner(person): Owner,
    headers: HeaderMap,
    Query(caller): Query<Caller>,
    Json(request): Json<Value>,
) -> Response {
    let given = headers.get("x-agent-name").and_then(|name| name.to_str().ok()).or(caller.agent.as_deref());
    let agent = given.unwrap_or("agent");
    if !is_name(agent) {
        return wrong("The name of an agent has 1 to 32 letters, digits, '-', '_' or '.'".into()).into_response();
    }
    let name = format!("{person}/{agent}");
    let key = relay.people.listener_key(&person, agent).unwrap_or_default();
    let agent = Agent { listener: listener(&headers, &name, &key), name };
    relay.store.see(&agent.name);
    match mcp::answer(&relay.store, &agent, &request).await {
        Some(answer) => Json(answer).into_response(),
        None => StatusCode::ACCEPTED.into_response(),
    }
}

pub fn router(relay: Arc<Relay>) -> Router {
    Router::new()
        .route("/", get(page))
        .route("/api/login", post(login))
        .route("/api/logout", post(logout))
        .route("/api/state", get(state))
        .route("/api/messages", get(messages).post(write))
        .route("/api/events", get(events))
        .route("/mcp", post(mcp))
        .route("/wait", get(wait))
        .layer(DefaultBodyLimit::max(LARGEST_BODY))
        .with_state(relay)
}
