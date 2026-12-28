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
use std::sync::LazyLock;

const RULES: &str = "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; \
    img-src 'self' blob: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const VERSION_LENGTH: usize = 12;
const FOLDER: &str = "/page/";
const DOCUMENT: &str = include_str!("page/index.html");

macro_rules! files {
    ($($name:literal),+ $(,)?) => { &[$(($name, include_str!(concat!("page/", $name)))),+] };
}

const FILES: &[(&str, &str)] = files![
    "icons.svg",
    "index.css",
    "index.js",
    "logo.svg",
    "components/channels.css",
    "components/channels.js",
    "components/context.js",
    "components/draft.css",
    "components/draft.js",
    "components/list.css",
    "components/list.js",
    "components/live.css",
    "components/live.js",
    "components/login.css",
    "components/login.js",
    "components/menu.css",
    "components/menu.js",
    "components/message.css",
    "components/message.js",
    "components/messages.css",
    "components/messages.js",
    "components/notice.css",
    "components/notice.js",
    "components/panel.css",
    "components/panel.js",
    "components/deletion.css",
    "components/deletion.js",
    "components/search.css",
    "components/search.js",
    "components/send.css",
    "components/send.js",
    "components/tab.js",
    "components/theme.js",
    "components/viewer.css",
    "components/viewer.js",
    "shared/base.css",
    "shared/conversation.js",
    "shared/dom.js",
    "shared/file.css",
    "shared/file.js",
    "shared/people.css",
    "shared/people.js",
    "shared/relay.js",
    "shared/room.js",
    "shared/text.css",
    "shared/text.js",
];

static VERSION: LazyLock<String> = LazyLock::new(|| {
    let contents = FILES.iter().map(|(_, content)| *content).chain([DOCUMENT]);
    hash(contents.collect::<String>())[..VERSION_LENGTH].to_owned()
});

pub fn versioned_folder() -> String {
    format!("{FOLDER}{}/", *VERSION)
}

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
    let folder = versioned_folder();
    let document = Bytes::from(DOCUMENT.replace(FOLDER, &folder));
    let link_to = |(name, _): &(&str, _)| Some(format!("<{folder}{name}>; rel={}", preload_of(name)?));
    let links: Vec<_> = FILES.iter().filter_map(link_to).collect();
    let preload = HeaderMap::from_iter([(LINK, HeaderValue::try_from(links.join(", ")).unwrap())]);
    let file = async move |Path((wanted, name)): Path<(String, String)>| {
        let (name, content) = FILES.iter().find(|(file, _)| *file == name).ok_or(StatusCode::NOT_FOUND)?;
        let cache = if wanted == *VERSION { "public, max-age=31536000, immutable" } else { "no-cache" };
        Ok::<_, StatusCode>((headers(name, cache), *content))
    };
    Router::new()
        .route("/", get(async move || (headers("index.html", "no-cache"), preload, document).into_response()))
        .route("/page/{version}/{*name}", get(file))
}
