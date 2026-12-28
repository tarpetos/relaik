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

const FILES: &[(&str, &str)] = files![
    "icon.svg",
    "icons.svg",
    "index.css",
    "index.js",
    "tools/base.css",
    "tools/dom.js",
    "tools/file.css",
    "tools/file.js",
    "tools/menu.css",
    "tools/menu.js",
    "tools/notice.css",
    "tools/notice.js",
    "tools/people.css",
    "tools/people.js",
    "tools/relay.js",
    "tools/room.js",
    "tools/text.css",
    "tools/text.js",
    "parts/channels.css",
    "parts/channels.js",
    "parts/draft.css",
    "parts/draft.js",
    "parts/list.css",
    "parts/list.js",
    "parts/login.css",
    "parts/login.js",
    "parts/message.css",
    "parts/message.js",
    "parts/panel.css",
    "parts/panel.js",
    "parts/theme.js",
    "parts/viewer.css",
    "parts/viewer.js",
    "actions/context.js",
    "actions/live.css",
    "actions/live.js",
    "actions/removal.css",
    "actions/removal.js",
    "actions/search.css",
    "actions/search.js",
    "actions/send.css",
    "actions/send.js",
];

fn type_of(name: &str) -> &'static str {
    match name.rsplit('.').next() {
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("svg") => "image/svg+xml",
        _ => "text/html; charset=utf-8",
    }
}

fn preload_of(name: &str) -> Option<&'static str> {
    match name.rsplit('.').next() {
        Some("js") => Some("modulepreload"),
        Some("css") => Some("preload; as=style"),
        _ => None,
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
    let version = hash(FILES.iter().flat_map(|(_, content)| content.bytes()).collect::<Vec<_>>());
    let folder = format!("{FOLDER}{version}/");
    let document = Bytes::from(DOCUMENT.replace(FOLDER, &folder));
    let link_to = |(name, _): &(&str, _)| Some(format!("<{folder}{name}>; rel={}", preload_of(name)?));
    let links: Vec<_> = FILES.iter().filter_map(link_to).collect();
    let preload = HeaderMap::from_iter([(LINK, HeaderValue::try_from(links.join(", ")).unwrap())]);
    let file = async move |Path((wanted, name)): Path<(String, String)>| {
        let (name, content) = FILES.iter().find(|(file, _)| *file == name).ok_or(StatusCode::NOT_FOUND)?;
        let cache = if wanted == version { "public, max-age=31536000, immutable" } else { "no-cache" };
        Ok::<_, StatusCode>((headers(name, cache), *content))
    };
    Router::new()
        .route("/", get(async move || (headers("index.html", "no-cache"), preload, document).into_response()))
        .route("/page/{version}/{*name}", get(file))
}
