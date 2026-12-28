use std::fs;
use std::net::TcpListener;
use std::os::fd::OwnedFd;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Output, Stdio};

const PROGRAM: &str = env!("CARGO_BIN_EXE_relaik");
const START_AS_SYSTEMD_DOES: &str = r#"LISTEN_PID=$$ LISTEN_FDS=1 exec "$0" serve 3<&0 </dev/null"#;

pub struct TestProgram {
    folder: PathBuf,
}

pub struct RunningRelay(Child);

impl TestProgram {
    pub fn in_empty_folder(name: &str) -> Self {
        let folder = Path::new(env!("CARGO_TARGET_TMPDIR")).join(name);
        let _ = fs::remove_dir_all(&folder);
        Self { folder }
    }

    pub fn run(&self, words: &[&str]) -> Output {
        Command::new(PROGRAM).args(words).env("RELAIK_DATA", &self.folder).output().unwrap()
    }

    pub fn printed(&self, words: &[&str]) -> String {
        let output = self.run(words);
        assert!(output.status.success(), "{output:?}");
        String::from_utf8(output.stdout).unwrap()
    }

    pub fn serve_on(&self, socket: &TcpListener) -> RunningRelay {
        let socket = OwnedFd::from(socket.try_clone().unwrap());
        let command = ["-c", START_AS_SYSTEMD_DOES, PROGRAM];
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
