use super::test_relay::TestRelay;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use std::fs;

#[tokio::test]
async fn page_comes_whole_without_token() {
    let relay = TestRelay::start();
    let mut paths = vec!["/".to_owned()];
    let mut seen = 0;
    while let Some(path) = paths.get(seen).cloned() {
        seen += 1;
        let response = relay.respond(Request::get(&path).body(Body::empty()).unwrap()).await;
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
async fn state_names_page_folder() {
    let relay = TestRelay::start();
    let page = relay.respond(Request::get("/").body(Body::empty()).unwrap()).await;
    let document = page.into_body().collect().await.unwrap().to_bytes();
    let state = relay.person("ann").get("/api/state").await.json();
    let script = format!("src=\"{}index.js\"", state["page_folder"].as_str().unwrap());
    assert!(str::from_utf8(&document).unwrap().contains(&script), "{script}");
}

#[tokio::test]
async fn page_headers_fit_into_proxy() {
    let relay = TestRelay::start();
    let page = relay.respond(Request::get("/").body(Body::empty()).unwrap()).await;
    let size: usize = page.headers().iter().map(|(name, value)| name.as_str().len() + value.len() + 4).sum();
    assert!(size < 3500, "{size}");
}
