use crate::disk::{ID_LENGTH, hex, write_private};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};

const NAME_LENGTH: usize = 32;

pub fn is_name(text: &str) -> bool {
    text.contains(|letter| letter != '.')
        && text.len() <= NAME_LENGTH
        && text.chars().all(|letter| letter.is_ascii_alphanumeric() || "-_.".contains(letter))
}

#[derive(Default, Serialize, Deserialize)]
struct Register(BTreeMap<String, String>);

pub struct People {
    file: PathBuf,
}

pub fn hash(token: impl AsRef<[u8]>) -> String {
    hex(Sha256::digest(token))
}

fn read(file: &Path) -> io::Result<Register> {
    match fs::read(file) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Register::default()),
        Err(error) => Err(error),
    }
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
        let token = hex(bytes);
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

    pub fn listener_key(&self, person: &str, agent: &str) -> Option<String> {
        let kept = read(&self.file).ok()?.0.remove(person)?;
        Some(hash(format!("{kept} listens as {agent}"))[..ID_LENGTH].to_owned())
    }

    pub fn owner_of(&self, token: &str) -> Option<String> {
        let wanted = hash(token);
        read(&self.file).ok()?.0.into_iter().find(|(_, kept)| *kept == wanted).map(|(name, _)| name)
    }
}
