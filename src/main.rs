mod disk;
mod files;
mod images;
mod mcp;
mod page;
mod people;
mod relay;
mod service;
mod store;
#[cfg(test)]
mod tests;
mod web;

use people::{NAME_RULE, People, is_name};
use relay::Relay;
use std::error::Error;
use std::net::{SocketAddr, TcpListener};
use std::os::fd::FromRawFd;
use std::os::unix::fs::DirBuilderExt;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use std::{env, fs};
use tokio::signal::unix::{SignalKind, signal};

const USAGE: &str = "relaik serve               start the server
relaik install [address]   keep it running in the background, for example at 0.0.0.0:7080
relaik add <name>          let a person in and show their token, or give them a new one
relaik remove <name>       take the access away
relaik list                show who has access

Only for commands that you run yourself, not for the installed relay:
RELAIK_DATA    folder of the messages and people, default ~/.local/share/relaik
RELAIK_LISTEN  address and port, default 127.0.0.1:7080";

const TIME_TO_FINISH: Duration = Duration::from_secs(5);
const FIRST_SOCKET: i32 = 3;

fn socket() -> Result<TcpListener, Box<dyn Error>> {
    let is_from_systemd = env::var("LISTEN_PID").is_ok_and(|id| id == std::process::id().to_string());
    let socket = if is_from_systemd && env::var("LISTEN_FDS").is_ok_and(|count| count == "1") {
        unsafe { TcpListener::from_raw_fd(FIRST_SOCKET) }
    } else {
        TcpListener::bind(env::var("RELAIK_LISTEN").as_deref().unwrap_or(web::DEFAULT_ADDRESS))?
    };
    socket.set_nonblocking(true)?;
    Ok(socket)
}

async fn serve(folder: PathBuf) -> Result<(), Box<dyn Error>> {
    let socket = tokio::net::TcpListener::from_std(socket()?)?;
    let relay = Arc::new(Relay::open(&folder)?);
    println!("Listening on http://{}, {} people have access", socket.local_addr()?, relay.people.names()?.len());
    let (mut stop, mut interrupt) = (signal(SignalKind::terminate())?, signal(SignalKind::interrupt())?);
    let closing = relay.clone();
    let (announce_stop, stop_announced) = tokio::sync::oneshot::channel();
    let server = axum::serve(socket, web::router(relay)).with_graceful_shutdown(async move {
        tokio::select! { _ = stop.recv() => (), _ = interrupt.recv() => () }
        closing.store.close();
        let _ = announce_stop.send(());
    });
    let too_late = async {
        let _ = stop_announced.await;
        tokio::time::sleep(TIME_TO_FINISH).await;
    };
    tokio::select! { result = server => Ok(result?), () = too_late => Ok(()) }
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn Error>> {
    let home = env::home_dir().ok_or("This user has no home folder")?;
    let folder = env::var_os("RELAIK_DATA").map_or_else(|| home.join(".local/share/relaik"), PathBuf::from);
    fs::DirBuilder::new().recursive(true).mode(0o700).create(&folder)?;
    let people = People::open(&folder);
    let words: Vec<String> = env::args().skip(1).collect();
    match words.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["serve"] => serve(folder).await?,
        ["install"] => service::install(&home, None)?,
        ["install", address] => {
            let address: SocketAddr = address.parse().map_err(|_| "An address looks like this: 0.0.0.0:7080")?;
            service::install(&home, Some(address))?;
        }
        ["add", name] if is_name(name) => println!("{}", people.add(name)?),
        ["add", _] => return Err(format!("A name has {NAME_RULE}").into()),
        ["remove", name] => println!("{}", if people.remove(name)? { "Removed" } else { "Nobody has this name" }),
        ["list"] => people.names()?.iter().for_each(|name| println!("{name}")),
        _ => println!("{USAGE}"),
    }
    Ok(())
}
