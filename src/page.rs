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
const DOCUMENT: &str = include_str!("page/page.html");

macro_rules! parts {
    ($($name:literal),+ $(,)?) => { &[$(($name, include_str!(concat!("page/", $name)))),+] };
}

const PARTS: &[(&str, &str)] = parts![
    "icon.svg",
    "page.css",
    "page.js",
    "channels.js",
    "context.js",
    "dom.js",
    "draft.js",
    "list.js",
    "live.js",
    "menu.js",
    "message.js",
    "naming.js",
    "notice.js",
    "panel.js",
    "people.js",
    "relay.js",
    "removal.js",
    "search.js",
    "send.js",
    "text.js",
    "viewer.js",
];

fn is_script(name: &str) -> bool {
    name.ends_with(".js")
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
    let version = hash(PARTS.iter().flat_map(|(_, content)| content.bytes()).collect::<Vec<_>>());
    let folder = format!("{FOLDER}{version}/");
    let document = Bytes::from(DOCUMENT.replace(FOLDER, &folder));
    let scripts = PARTS.iter().filter(|(name, _)| is_script(name));
    let links: Vec<_> = scripts.map(|(name, _)| format!("<{folder}{name}>; rel=modulepreload")).collect();
    let preload = HeaderMap::from_iter([(LINK, HeaderValue::try_from(links.join(", ")).unwrap())]);
    let part = async move |Path((wanted, name)): Path<(String, String)>| {
        let (name, content) = PARTS.iter().find(|(part, _)| *part == name).ok_or(StatusCode::NOT_FOUND)?;
        let cache = if wanted == version { "public, max-age=31536000, immutable" } else { "no-cache" };
        Ok::<_, StatusCode>((headers(name, cache), *content))
    };
    Router::new()
        .route("/", get(async move || (headers("page.html", "no-cache"), preload, document).into_response()))
        .route("/page/{version}/{name}", get(part))
}
