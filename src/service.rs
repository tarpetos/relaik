use std::error::Error;
use std::net::SocketAddr;
use std::path::Path;
use std::process::Command;
use std::thread::sleep;
use std::time::Duration;
use std::{env, fs};

const SERVICE: &str = include_str!("service/relaik.service");
const SOCKET: &str = include_str!("service/relaik.socket");
const FIRST_MOMENT: Duration = Duration::from_secs(1);

fn run(program: &str, words: &[&str]) -> Result<(), Box<dyn Error>> {
    let status = Command::new(program).args(words).status().map_err(|error| format!("{program}: {error}"))?;
    if status.success() { Ok(()) } else { Err(format!("This failed: {program} {}", words.join(" ")).into()) }
}

pub fn install(home: &Path, address: Option<SocketAddr>) -> Result<(), Box<dyn Error>> {
    let (programs, units) = (home.join(".local/bin"), home.join(".config/systemd/user"));
    let address_folder = units.join("relaik.socket.d");
    fs::create_dir_all(&programs)?;
    fs::create_dir_all(&address_folder)?;
    let new_program = programs.join("relaik.new");
    fs::copy(env::current_exe()?, &new_program)?;
    fs::rename(new_program, programs.join("relaik"))?;
    fs::write(units.join("relaik.service"), SERVICE)?;
    fs::write(units.join("relaik.socket"), SOCKET)?;
    run("systemctl", &["--user", "daemon-reload"])?;
    if let Some(address) = address {
        run("systemctl", &["--user", "stop", "relaik.socket", "relaik.service"])?;
        let lines = format!("[Socket]\nListenStream=\nListenStream={address}\n");
        fs::write(address_folder.join("address.conf"), lines)?;
        run("systemctl", &["--user", "daemon-reload"])?;
    }
    run("systemctl", &["--user", "enable", "--quiet", "relaik.socket", "relaik.service"])?;
    run("systemctl", &["--user", "restart", "relaik.service"])?;
    sleep(FIRST_MOMENT);
    run("journalctl", &["--user", "--unit=relaik", "--lines=1", "--output=cat"])?;
    run("systemctl", &["--user", "is-active", "relaik.service"])?;
    if run("loginctl", &["--no-ask-password", "enable-linger"]).is_err() {
        println!("Run this once, or the relay stops when you log out: sudo loginctl enable-linger $USER");
    }
    Ok(())
}
