use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};

const NAME_LENGTH: usize = 32;

pub fn is_name(text: &str) -> bool {
    text.contains(|c| c != '.')
        && text.len() <= NAME_LENGTH
        && text.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
}

/// Everybody who may enter: the name of a person and the hash of their token.
#[derive(Default, Serialize, Deserialize)]
struct Register(BTreeMap<String, String>);

pub struct People {
    file: PathBuf,
}

pub fn hash(token: impl AsRef<[u8]>) -> String {
    Sha256::digest(token).iter().map(|byte| format!("{byte:02x}")).collect()
}

fn read(file: &Path) -> io::Result<Register> {
    match fs::read(file) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Register::default()),
        Err(error) => Err(error),
    }
}

/// Writes a file that only its owner may read, and replaces the old one in one step.
pub fn write_private(file: &Path, bytes: &[u8]) -> io::Result<()> {
    let unfinished = file.with_extension("unfinished");
    let mut output = OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&unfinished)?;
    output.write_all(bytes)?;
    output.sync_data()?;
    fs::rename(unfinished, file)
}

impl People {
    pub fn open(folder: &Path) -> Self {
        Self { file: folder.join("people.json") }
    }

    fn change(&self, action: impl FnOnce(&mut Register)) -> io::Result<()> {
        let mut register = read(&self.file)?;
        action(&mut register);
        write_private(&self.file, &serde_json::to_vec_pretty(&register)?)
    }

    pub fn add(&self, name: &str) -> io::Result<String> {
        let mut bytes = [0u8; 24];
        File::open("/dev/urandom")?.read_exact(&mut bytes)?;
        let token: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
        self.change(|register| {
            register.0.insert(name.to_owned(), hash(&token));
        })?;
        Ok(token)
    }

    pub fn remove(&self, name: &str) -> io::Result<bool> {
        let mut was_known = false;
        self.change(|register| was_known = register.0.remove(name).is_some())?;
        Ok(was_known)
    }

    pub fn names(&self) -> io::Result<Vec<String>> {
        Ok(read(&self.file)?.0.into_keys().collect())
    }

    /// The key of one agent's listener. It allows waiting and exchanging images, and ends with the person's token.
    pub fn listener_key(&self, person: &str, agent: &str) -> Option<String> {
        let kept = read(&self.file).ok()?.0.remove(person)?;
        Some(hash(format!("{kept} listens as {agent}"))[..32].to_owned())
    }

    /// Reads the small file every time, so a new or removed person counts at once.
    pub fn owner_of(&self, token: &str) -> Option<String> {
        let wanted = hash(token);
        read(&self.file).ok()?.0.into_iter().find(|(_, kept)| *kept == wanted).map(|(name, _)| name)
    }
}
