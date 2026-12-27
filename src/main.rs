mod mcp;
mod people;
mod store;
#[cfg(test)]
mod tests;
mod web;

use people::{People, is_name};
use std::error::Error;
use std::path::PathBuf;
use std::sync::Arc;
use std::{env, fs};
use store::Store;
use web::Relay;

const USAGE: &str = "agent-relay serve            start the server
agent-relay add <name>       let a person in and show their token, or give them a new one
agent-relay remove <name>    take the access away
agent-relay list             show who has access

AGENT_RELAY_DATA     folder of the messages and people, default ./data
AGENT_RELAY_LISTEN   address and port, default 127.0.0.1:7080";

fn setting(name: &str, default: &str) -> String {
    env::var(name).unwrap_or_else(|_| default.to_owned())
}

async fn serve(folder: PathBuf) -> Result<(), Box<dyn Error>> {
    let relay = Relay { store: Store::open(&folder)?, people: People::open(&folder) };
    let listener = tokio::net::TcpListener::bind(setting("AGENT_RELAY_LISTEN", "127.0.0.1:7080")).await?;
    println!("Listening on http://{}, {} people have access", listener.local_addr()?, relay.people.names()?.len());
    Ok(axum::serve(listener, web::router(Arc::new(relay))).await?)
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn Error>> {
    let folder = PathBuf::from(setting("AGENT_RELAY_DATA", "data"));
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
