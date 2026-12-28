use crate::disk::hash;
use axum::Router;
use axum::body::Bytes;
use axum::extract::Path;
use axum::http::header::{
    CACHE_CONTROL, CONTENT_SECURITY_POLICY, CONTENT_TYPE, HeaderName, HeaderValue, LINK, X_CONTENT_TYPE_OPTIONS,
};
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::routing::get;

const RULES: &str = "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; \
    img-src 'self' blob: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const FOLDER: &str = "/page/";
const DOCUMENT: &str = include_str!("page/index.html");

macro_rules! files {
    ($($name:literal),+ $(,)?) => { &[$(($name, include_str!(concat!("page/", $name)))),+] };
}

macro_rules! joined {
    ($($name:literal),+ $(,)?) => { concat!($(include_str!(concat!("page/", $name)), "\n"),+) };
}

const STYLES: &str = joined![
    "index.css",
    "tools/menu.css",
    "tools/notice.css",
    "tools/people.css",
    "tools/text.css",
    "parts/channels.css",
    "parts/draft.css",
    "parts/list.css",
    "parts/message.css",
    "parts/naming.css",
    "parts/panel.css",
    "parts/theme.css",
    "parts/viewer.css",
    "actions/live.css",
    "actions/removal.css",
    "actions/search.css",
    "actions/send.css",
];

const SCRIPTS: &[(&str, &str)] = files![
    "index.js",
    "tools/dom.js",
    "tools/menu.js",
    "tools/notice.js",
    "tools/people.js",
    "tools/relay.js",
    "tools/text.js",
    "parts/channels.js",
    "parts/draft.js",
    "parts/list.js",
    "parts/message.js",
    "parts/naming.js",
    "parts/panel.js",
    "parts/theme.js",
    "parts/viewer.js",
    "actions/context.js",
    "actions/live.js",
    "actions/removal.js",
    "actions/search.js",
    "actions/send.js",
];

const OTHERS: &[(&str, &str)] = &[("icon.svg", include_str!("page/icon.svg")), ("styles.css", STYLES)];

fn files() -> impl Iterator<Item = &'static (&'static str, &'static str)> {
    OTHERS.iter().chain(SCRIPTS)
}

fn type_of(name: &str) -> &'static str {
    match name.rsplit('.').next() {
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("svg") => "image/svg+xml",
        _ => "text/html; charset=utf-8",
    }
}

fn headers(name: &str, cache: &'static str) -> [(HeaderName, &'static str); 4] {
    [
        (CONTENT_TYPE, type_of(name)),
        (CONTENT_SECURITY_POLICY, RULES),
        (X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (CACHE_CONTROL, cache),
    ]
}

pub fn router<S: Clone + Send + Sync + 'static>() -> Router<S> {
    let version = hash(files().flat_map(|(_, content)| content.bytes()).collect::<Vec<_>>());
    let folder = format!("{FOLDER}{version}/");
    let document = Bytes::from(DOCUMENT.replace(FOLDER, &folder));
    let links: Vec<_> = SCRIPTS.iter().map(|(name, _)| format!("<{folder}{name}>; rel=modulepreload")).collect();
    let preload = HeaderMap::from_iter([(LINK, HeaderValue::try_from(links.join(", ")).unwrap())]);
    let file = async move |Path((wanted, name)): Path<(String, String)>| {
        let (name, content) = files().find(|(file, _)| *file == name).ok_or(StatusCode::NOT_FOUND)?;
        let cache = if wanted == version { "public, max-age=31536000, immutable" } else { "no-cache" };
        Ok::<_, StatusCode>((headers(name, cache), *content))
    };
    Router::new()
        .route("/", get(async move || (headers("index.html", "no-cache"), preload, document).into_response()))
        .route("/page/{version}/{*name}", get(file))
}
