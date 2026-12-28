use std::net::TcpListener;
use std::os::fd::OwnedFd;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Output, Stdio};
use std::{env, fs};

const START_AS_SYSTEMD_DOES: &str = r#"LISTEN_PID=$$ LISTEN_FDS=1 exec "$0" serve 3<&0 </dev/null"#;

pub struct TestProgram {
    folder: PathBuf,
}

pub struct RunningRelay(Child);

fn program() -> String {
    env::var("RELAIK_PROGRAM").unwrap_or_else(|_| env!("CARGO_BIN_EXE_relaik").to_owned())
}

impl TestProgram {
    pub fn in_empty_folder(name: &str) -> Self {
        let folder = Path::new(env!("CARGO_TARGET_TMPDIR")).join(name);
        let _ = fs::remove_dir_all(&folder);
        Self { folder }
    }

    pub fn run(&self, words: &[&str]) -> Output {
        Command::new(program()).args(words).env("RELAIK_DATA", &self.folder).output().unwrap()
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
        let mut shell = Command::new("sh");
        shell.args(command).env("RELAIK_DATA", &self.folder).env("RELAIK_LISTEN", "no address");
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
