mod files;
mod images;
mod mcp;
mod people;
mod store;
#[cfg(test)]
mod tests;
mod web;

use files::Files;
use images::Images;
use people::{People, is_name};
use std::error::Error;
use std::net::TcpListener;
use std::os::fd::FromRawFd;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use std::{env, fs};
use store::Store;
use tokio::signal::unix::{SignalKind, signal};
use web::Relay;

const USAGE: &str = "relaik serve           start the server
relaik add <name>      let a person in and show their token, or give them a new one
relaik remove <name>   take the access away
relaik list            show who has access

RELAIK_DATA    folder of the messages and people, default ./data
RELAIK_LISTEN  address and port, default 127.0.0.1:7080";

/// How long answers that are under way may take after the request to stop.
const LAST_ANSWERS: Duration = Duration::from_secs(5);
const FIRST_SOCKET: i32 = 3;

fn setting(name: &str, default: &str) -> String {
    env::var(name).unwrap_or_else(|_| default.to_owned())
}

/// Takes the socket that systemd keeps open, so connections wait during a restart and none is refused.
fn listener() -> Result<TcpListener, Box<dyn Error>> {
    let is_ours = env::var("LISTEN_PID").is_ok_and(|id| id == std::process::id().to_string());
    let listener = if is_ours && env::var("LISTEN_FDS").is_ok_and(|count| count == "1") {
        // SAFETY: systemd passes exactly one open socket under this number, and nothing else here uses it.
        unsafe { TcpListener::from_raw_fd(FIRST_SOCKET) }
    } else {
        TcpListener::bind(setting("RELAIK_LISTEN", "127.0.0.1:7080"))?
    };
    listener.set_nonblocking(true)?;
    Ok(listener)
}

async fn serve(folder: PathBuf) -> Result<(), Box<dyn Error>> {
    let relay = Relay {
        store: Store::open(&folder)?,
        people: People::open(&folder),
        images: Images::open(&folder),
        files: Files::open(&folder),
    };
    let listener = tokio::net::TcpListener::from_std(listener()?)?;
    println!("Listening on http://{}, {} people have access", listener.local_addr()?, relay.people.names()?.len());
    let relay = Arc::new(relay);
    let (mut stop, mut interrupt) = (signal(SignalKind::terminate())?, signal(SignalKind::interrupt())?);
    let closing = relay.clone();
    let (is_stopping, stopping) = tokio::sync::oneshot::channel();
    let server = axum::serve(listener, web::router(relay)).with_graceful_shutdown(async move {
        tokio::select! { _ = stop.recv() => (), _ = interrupt.recv() => () }
        closing.store.close();
        let _ = is_stopping.send(());
    });
    let too_late = async {
        let _ = stopping.await;
        tokio::time::sleep(LAST_ANSWERS).await;
    };
    tokio::select! { result = server => Ok(result?), () = too_late => Ok(()) }
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn Error>> {
    let folder = PathBuf::from(setting("RELAIK_DATA", "data"));
    fs::create_dir_all(&folder)?;
    let people = People::open(&folder);
    let words: Vec<String> = env::args().skip(1).collect();
    match words.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["serve"] => serve(folder).await?,
        ["add", name] if is_name(name) => println!("{}", people.add(name)?),
        ["add", _] => return Err("A name has 1 to 32 letters, digits, '-', '_' or '.'".into()),
        ["remove", name] => println!("{}", if people.remove(name)? { "Removed" } else { "Nobody has this name" }),
        ["list"] => people.names()?.iter().for_each(|name| println!("{name}")),
        _ => println!("{USAGE}"),
    }
    Ok(())
}
