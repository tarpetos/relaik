use crate::files::{self, StoredFile};
use crate::images::{self, Image};
use crate::mcp::{self, Agent};
use crate::page;
use crate::people::{NAME_LENGTH, NAME_RULE, is_name};
use crate::relay::{Draft, Refusal, Relay};
use crate::store::{Kind, Message, Part, Verdict};
use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, FromRequestParts, Path, Query, State};
use axum::http::header::{
    AUTHORIZATION, CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_SECURITY_POLICY, CONTENT_TYPE, COOKIE,
    HOST, HeaderName, SET_COOKIE, X_CONTENT_TYPE_OPTIONS,
};
use axum::http::request::Parts;
use axum::http::{HeaderMap, StatusCode};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use futures_util::{StreamExt, stream};
use serde::Deserialize;
use serde_json::{Value, json};
use std::convert::Infallible;
use std::io;
use std::sync::Arc;
use std::time::Duration;

pub const DEFAULT_ADDRESS: &str = "127.0.0.1:7080";
const COOKIE_NAME: &str = "agent-relay";
const COOKIE_SECONDS: u32 = 180 * 24 * 3600;
const LARGEST_BODY: usize = 128 * 1024;
const LISTENS: Duration = Duration::from_secs(90);
const RETURNS: Duration = Duration::from_millis(500);

const UPLOADED: [(HeaderName, &str); 3] = [
    (X_CONTENT_TYPE_OPTIONS, "nosniff"),
    (CONTENT_SECURITY_POLICY, "default-src 'none'; sandbox"),
    (CACHE_CONTROL, "private, max-age=31536000, immutable"),
];

type Shared = State<Arc<Relay>>;
type Failure = (StatusCode, String);

struct Person(String);

fn token_in(headers: &HeaderMap) -> Option<&str> {
    let bearer = headers.get(AUTHORIZATION).and_then(|value| value.to_str().ok()?.strip_prefix("Bearer "));
    let cookies = headers.get(COOKIE).and_then(|value| value.to_str().ok()).unwrap_or_default();
    let cookie = || cookies.split("; ").find_map(|pair| pair.strip_prefix(COOKIE_NAME)?.strip_prefix('='));
    bearer.or_else(cookie).map(str::trim)
}

impl FromRequestParts<Arc<Relay>> for Person {
    type Rejection = Failure;

    async fn from_request_parts(parts: &mut Parts, relay: &Arc<Relay>) -> Result<Self, Failure> {
        let person = token_in(&parts.headers).and_then(|token| relay.people.person_of(token));
        person.map(Person).ok_or((StatusCode::UNAUTHORIZED, "The token is missing or wrong".into()))
    }
}

struct OnPage(String);

impl FromRequestParts<Arc<Relay>> for OnPage {
    type Rejection = Failure;

    async fn from_request_parts(parts: &mut Parts, relay: &Arc<Relay>) -> Result<Self, Failure> {
        let Person(name) = Person::from_request_parts(parts, relay).await?;
        if parts.headers.contains_key(AUTHORIZATION) {
            return Err((StatusCode::FORBIDDEN, "Only people can do this, on the page".into()));
        }
        Ok(Self(name))
    }
}

struct Guest;

impl FromRequestParts<Arc<Relay>> for Guest {
    type Rejection = Failure;

    async fn from_request_parts(parts: &mut Parts, relay: &Arc<Relay>) -> Result<Self, Failure> {
        let has_key = Query::<Listener>::try_from_uri(&parts.uri).is_ok_and(|listener| listener.is_valid(relay));
        if has_key { Ok(Self) } else { Person::from_request_parts(parts, relay).await.map(|_| Self) }
    }
}

fn is_encrypted(headers: &HeaderMap) -> bool {
    headers.get("x-forwarded-proto").is_some_and(|scheme| scheme == "https")
}

fn wrong(problem: String) -> Failure {
    (StatusCode::BAD_REQUEST, problem)
}

fn broken(error: io::Error) -> Failure {
    (StatusCode::INTERNAL_SERVER_ERROR, error.to_string())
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
    let person =
        relay.people.person_of(token).ok_or((StatusCode::UNAUTHORIZED, "This token is not known".to_owned()))?;
    let secure = if is_encrypted(&headers) { "; Secure" } else { "" };
    let cookie = format!("{COOKIE_NAME}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={COOKIE_SECONDS}{secure}");
    Ok(([(SET_COOKIE, cookie)], Json(json!({"name": person}))))
}

async fn logout() -> impl IntoResponse {
    [(SET_COOKIE, format!("{COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0"))]
}

async fn state(State(relay): Shared, Person(name): Person) -> Json<Value> {
    Json(json!({
        "name": name,
        "page_folder": page::versioned_folder(),
        "channels": relay.store.channels(),
        "present": relay.store.presences(),
        "limits": {
            "name": NAME_LENGTH,
            "images": {
                "most": images::MOST,
                "largest": images::LARGEST,
                "types": images::TYPES.map(|(_, media_type)| media_type),
            },
            "files": {"most": files::MOST, "largest": files::LARGEST},
        },
    }))
}

#[derive(Deserialize)]
struct Wanted {
    channel: Option<String>,
    before: Option<u64>,
    after: Option<u64>,
    limit: Option<usize>,
    #[serde(default)]
    search: String,
}

async fn messages(State(relay): Shared, _: Person, Query(wanted): Query<Wanted>) -> Json<Vec<Message>> {
    let Wanted { channel, before, after, limit, search } = wanted;
    let part = before.map(Part::Before).or(after.map(Part::After)).unwrap_or(Part::Newest);
    Json(relay.store.history(channel.as_deref(), part, limit.unwrap_or(200).min(500), &search))
}

async fn write(State(relay): Shared, Person(name): Person, Json(draft): Json<Draft>) -> Result<Json<Message>, Failure> {
    relay.post(&name, Kind::Person, draft).map(Json).map_err(|refusal| match refusal {
        Refusal::Wrong(problem) => wrong(problem),
        Refusal::Broken(error) => broken(error),
    })
}

#[derive(Deserialize)]
struct GivenVerdict {
    message: u64,
    verdict: Verdict,
}

async fn judge(
    State(relay): Shared,
    OnPage(name): OnPage,
    Json(given): Json<GivenVerdict>,
) -> Result<Json<Value>, Failure> {
    match relay.store.judge(&name, given.message, given.verdict) {
        Ok(true) => Ok(Json(json!({}))),
        Ok(false) => Err((StatusCode::NOT_FOUND, "There is no such message".into())),
        Err(error) => Err(broken(error)),
    }
}

async fn delete_channel(
    State(relay): Shared,
    OnPage(name): OnPage,
    Path(channel): Path<String>,
) -> Result<Json<Value>, Failure> {
    match relay.delete_channel(channel, name).await {
        Ok(true) => Ok(Json(json!({}))),
        Ok(false) => Err((StatusCode::NOT_FOUND, "There is no such channel".into())),
        Err(error) => Err(broken(error)),
    }
}

#[derive(Deserialize)]
struct Upload {
    #[serde(default)]
    name: String,
}

async fn upload(
    State(relay): Shared,
    _: Guest,
    Query(upload): Query<Upload>,
    bytes: Bytes,
) -> Result<Json<Image>, Failure> {
    relay.images.save(&upload.name, &bytes).map(Json).map_err(wrong)
}

async fn image(State(relay): Shared, _: Guest, Path(id): Path<String>) -> Result<impl IntoResponse, Failure> {
    let (media_type, bytes) =
        relay.images.load(&id).ok_or((StatusCode::NOT_FOUND, "There is no such image".to_owned()))?;
    Ok(([(CONTENT_TYPE, media_type)], UPLOADED, bytes))
}

async fn upload_file(
    State(relay): Shared,
    _: Guest,
    Query(upload): Query<Upload>,
    headers: HeaderMap,
    body: Body,
) -> Result<Json<StoredFile>, Failure> {
    let size = headers.get(CONTENT_LENGTH).and_then(|size| size.to_str().ok()?.parse().ok()).unwrap_or(0);
    let refused = |problem| (StatusCode::PAYLOAD_TOO_LARGE, problem);
    relay.files.check_size(size).map_err(refused)?;
    relay.files.save(&upload.name, body.into_data_stream()).await.map(Json).map_err(wrong)
}

async fn file(State(relay): Shared, _: Guest, Path(id): Path<String>) -> Result<impl IntoResponse, Failure> {
    let (size, pieces) = relay.files.load(&id).ok_or((StatusCode::NOT_FOUND, "There is no such file".to_owned()))?;
    let headers = [
        (CONTENT_TYPE, "application/octet-stream".to_owned()),
        (CONTENT_LENGTH, size.to_string()),
        (CONTENT_DISPOSITION, "attachment".to_owned()),
    ];
    Ok((headers, UPLOADED, Body::from_stream(pieces)))
}

#[derive(Deserialize)]
struct Since {
    after: u64,
}

async fn events(State(relay): Shared, _: Person, headers: HeaderMap, Query(since): Query<Since>) -> impl IntoResponse {
    let last = headers.get("last-event-id").and_then(|id| id.to_str().ok()?.parse().ok());
    let token = token_in(&headers).unwrap_or_default().to_owned();
    let start = (relay.store.changes(), last.unwrap_or(since.after), relay.store.deletions(), relay, token);
    let events = stream::unfold(start, |(mut changes, after, deletions, relay, token)| async move {
        loop {
            changes.borrow_and_update();
            if relay.store.is_closing() {
                return None;
            }
            if let Some(deletion) = relay.store.deletion(deletions) {
                relay.people.person_of(&token)?;
                let event = Event::default().event("deleted").json_data(&deletion).ok()?;
                return Some((Ok::<_, Infallible>(event), (changes, after, deletions + 1, relay, token)));
            }
            let found = relay.store.after(after, 200);
            if let Some(last) = found.last().map(|message| message.id) {
                relay.people.person_of(&token)?;
                let event = Event::default().id(last.to_string()).json_data(&found).ok()?;
                return Some((Ok(event), (changes, last, deletions, relay, token)));
            }
            changes.changed().await.ok()?;
        }
    });
    let hurry = Event::default().retry(RETURNS);
    let events = stream::iter([Ok(hurry)]).chain(events);
    ([("x-accel-buffering", "no")], Sse::new(events).keep_alive(KeepAlive::default()))
}

fn address(headers: &HeaderMap) -> String {
    let is_address =
        |host: &&str| host.chars().all(|letter| letter.is_ascii_alphanumeric() || "-.:[]".contains(letter));
    let host = headers.get(HOST).and_then(|host| host.to_str().ok()).filter(is_address).unwrap_or(DEFAULT_ADDRESS);
    format!("{}://{host}", if is_encrypted(headers) { "https" } else { "http" })
}

#[derive(Deserialize)]
struct Listener {
    agent: String,
    key: String,
}

impl Listener {
    fn is_valid(&self, relay: &Relay) -> bool {
        let key = self.agent.split_once('/').and_then(|(person, agent)| relay.people.listener_key(person, agent));
        key.is_some_and(|key| key == self.key)
    }
}

async fn wait(State(relay): Shared, Query(listener): Query<Listener>) -> Response {
    if !listener.is_valid(&relay) {
        return "This listener is not valid. Call overview for a new one.\n".into_response();
    }
    match relay.store.wait_for_call(&listener.agent, LISTENS).await {
        Some(Message { verdict: Some(_), from, channel, reply_to, .. }) => format!(
            "{from} gave a verdict on #{} in {channel} on the relay, and it is for you. Call read_new_messages, act on it, \
            then start this listener again.\n",
            reply_to.unwrap_or_default()
        )
        .into_response(),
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
    Person(person): Person,
    headers: HeaderMap,
    Query(caller): Query<Caller>,
    Json(request): Json<Value>,
) -> Response {
    let given = headers.get("x-agent-name").map(|name| name.to_str().unwrap_or_default()).or(caller.agent.as_deref());
    let agent = given.unwrap_or("agent");
    if !is_name(agent) {
        return wrong(format!("The name of an agent has {NAME_RULE}")).into_response();
    }
    let name = format!("{person}/{agent}");
    let key = relay.people.listener_key(&person, agent).unwrap_or_default();
    let agent = Agent { address: address(&headers), pass: format!("agent={name}&key={key}"), name };
    relay.store.see(&agent.name);
    match mcp::answer(&relay, &agent, &request).await {
        Some(answer) => Json(answer).into_response(),
        None => StatusCode::ACCEPTED.into_response(),
    }
}

pub fn router(relay: Arc<Relay>) -> Router {
    Router::new()
        .merge(page::router())
        .route("/api/login", post(login))
        .route("/api/logout", post(logout))
        .route("/api/state", get(state))
        .route("/api/messages", get(messages).post(write))
        .route("/api/verdicts", post(judge))
        .route("/api/channels/{name}", delete(delete_channel))
        .route("/api/events", get(events))
        .route("/images", post(upload).layer(DefaultBodyLimit::max(images::LARGEST)))
        .route("/images/{id}", get(image))
        .route("/files", post(upload_file).put(upload_file))
        .route("/files/{id}", get(file))
        .route("/mcp", post(mcp))
        .route("/wait", get(wait))
        .layer(DefaultBodyLimit::max(LARGEST_BODY))
        .with_state(relay)
}
