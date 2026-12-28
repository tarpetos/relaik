use std::ffi::OsStr;
use std::net::TcpListener;
use std::os::fd::OwnedFd;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Output, Stdio};
use std::{env, fs};

const START_AS_SYSTEMD_DOES: &str = r#"LISTEN_PID=$$ LISTEN_FDS=1 exec "$0" serve 3<&0 </dev/null"#;

const SUBSTITUTE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/program/substitute.sh");

pub struct TestProgram {
    pub home: PathBuf,
}

pub struct RunningRelay(Child);

fn program() -> String {
    env::var("RELAIK_PROGRAM").unwrap_or_else(|_| env!("CARGO_BIN_EXE_relaik").to_owned())
}

impl TestProgram {
    pub fn in_empty_home(name: &str) -> Self {
        let home = Path::new(env!("CARGO_TARGET_TMPDIR")).join(name);
        let _ = fs::remove_dir_all(&home);
        fs::create_dir_all(home.join("substitutes")).unwrap();
        for command in ["systemctl", "journalctl", "loginctl"] {
            symlink(SUBSTITUTE, home.join("substitutes").join(command)).unwrap();
        }
        Self { home }
    }

    fn command(&self, program: impl AsRef<OsStr>) -> Command {
        let path = format!("{}:{}", self.home.join("substitutes").display(), env::var("PATH").unwrap());
        let mut command = Command::new(program);
        command.env("HOME", &self.home).env("PATH", path).env_remove("RELAIK_DATA");
        command
    }

    pub fn run(&self, words: &[&str]) -> Output {
        self.command(program()).args(words).output().unwrap()
    }

    pub fn take_system_commands(&self) -> String {
        let list = self.home.join("system-commands");
        let commands = fs::read_to_string(&list).unwrap_or_default();
        let _ = fs::remove_file(list);
        commands
    }

    pub fn printed(&self, words: &[&str]) -> String {
        let output = self.run(words);
        assert!(output.status.success(), "{output:?}");
        String::from_utf8(output.stdout).unwrap()
    }

    pub fn serve_on(&self, socket: &TcpListener) -> RunningRelay {
        let socket = OwnedFd::from(socket.try_clone().unwrap());
        let program = program();
        let command = ["-c", START_AS_SYSTEMD_DOES, &program];
        let mut shell = self.command("sh");
        shell.args(command).env("RELAIK_LISTEN", "no address");
        RunningRelay(shell.stdin(Stdio::from(socket)).stdout(Stdio::null()).spawn().unwrap())
    }
}

impl RunningRelay {
    pub fn stop_as_systemd_does(mut self) {
        let id = self.0.id().to_string();
        assert!(Command::new("kill").args(["-TERM", &id]).status().unwrap().success());
        assert!(self.0.wait().unwrap().success());
    }
}

impl Drop for RunningRelay {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
