//! Files of any kind in messages. They go to the disk and back in pieces, so a large one needs no memory.

use crate::images::{is_hash, short_name, size_of};
use futures_util::{Stream, StreamExt, stream};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

pub const LARGEST: u64 = 512 << 20;
pub const MOST: usize = 10;
pub const FOLDER: &str = "files";
const LARGEST_FOLDER: u64 = 10 << 30;
const PIECE: usize = 256 << 10;
const CHECK_EVERY: u64 = 64 << 20;
const UNFINISHED: &str = "unfinished-";
const NO_ROOM: &str = "The relay has no room for more files";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Attachment {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub size: u64,
}

pub struct Files {
    folder: PathBuf,
    uploads: AtomicU64,
    largest: u64,
}

/// An upload that is not whole yet. It disappears when the sender gives up.
struct Unfinished(PathBuf);

impl Drop for Unfinished {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn is_id(id: &str) -> bool {
    id.len() == 32 && is_hash(id)
}

fn broken(error: impl ToString) -> String {
    error.to_string()
}

/// A name that is safe in a command and as a file: letters, digits, '-', '_' and '.', and no hidden file.
pub fn plain_name(name: &str) -> String {
    let safe: String =
        name.chars().map(|c| if c.is_ascii_alphanumeric() || "-_.".contains(c) { c } else { '_' }).collect();
    let safe = safe.trim_start_matches(['.', '-']);
    if safe.is_empty() { "file".to_owned() } else { safe.to_owned() }
}

pub fn readable(size: u64) -> String {
    match size {
        0..1024 => format!("{size} bytes"),
        1024..1_048_576 => format!("{:.0} KB", size as f64 / 1024.0),
        _ => format!("{:.1} MB", size as f64 / 1_048_576.0),
    }
}

impl Files {
    pub fn open(folder: &Path) -> Self {
        Self::with_limit(folder, LARGEST)
    }

    pub fn with_limit(folder: &Path, largest: u64) -> Self {
        let folder = folder.join(FOLDER);
        let old = fs::read_dir(&folder).into_iter().flatten().flatten();
        for file in old.filter(|file| file.file_name().to_string_lossy().starts_with(UNFINISHED)) {
            let _ = fs::remove_file(file.path());
        }
        Self { folder, uploads: AtomicU64::new(0), largest }
    }

    pub fn path(&self, id: &str) -> PathBuf {
        self.folder.join(id)
    }

    /// How much is stored, with unfinished uploads and the backups of removed channels.
    fn used(&self) -> u64 {
        let backups = fs::read_dir(self.folder.with_file_name("removed")).into_iter().flatten().flatten();
        size_of(&self.folder) + backups.map(|backup| size_of(&backup.path().join(FOLDER))).sum::<u64>()
    }

    fn too_large(&self) -> String {
        format!("A file has at most {}", readable(self.largest))
    }

    /// Whether a file of this size may come. Asked before the first byte, so nobody sends for nothing.
    pub fn check_size(&self, size: u64) -> Result<(), String> {
        if size > self.largest {
            return Err(self.too_large());
        }
        if self.used() + size > LARGEST_FOLDER { Err(NO_ROOM.into()) } else { Ok(()) }
    }

    pub async fn save<B: AsRef<[u8]>, E: ToString>(
        &self,
        name: &str,
        pieces: impl Stream<Item = Result<B, E>>,
    ) -> Result<Attachment, String> {
        fs::create_dir_all(&self.folder).map_err(broken)?;
        let number = self.uploads.fetch_add(1, Ordering::Relaxed);
        let unfinished = Unfinished(self.path(&format!("{UNFINISHED}{number}")));
        let mut options = OpenOptions::new();
        let mut file =
            options.write(true).create(true).truncate(true).mode(0o600).open(&unfinished.0).map_err(broken)?;
        let (mut sum, mut size, mut checked) = (Sha256::new(), 0, 0);
        let mut pieces = std::pin::pin!(pieces);
        while let Some(piece) = pieces.next().await {
            let piece = piece.map_err(broken)?;
            let piece = piece.as_ref();
            size += piece.len() as u64;
            if size > self.largest {
                return Err(self.too_large());
            }
            if size > checked + CHECK_EVERY {
                if self.used() > LARGEST_FOLDER {
                    return Err(NO_ROOM.into());
                }
                checked = size;
            }
            sum.update(piece);
            file.write_all(piece).map_err(broken)?;
        }
        if size == 0 {
            return Err("The file is empty".into());
        }
        file.sync_data().map_err(broken)?;
        let id: String = sum.finalize().iter().take(16).map(|byte| format!("{byte:02x}")).collect();
        fs::rename(&unfinished.0, self.path(&id)).map_err(broken)?;
        Ok(Attachment { id, name: short_name(name, "file"), size })
    }

    /// The size of a file and its content in pieces.
    pub fn load(&self, id: &str) -> Option<(u64, impl Stream<Item = io::Result<Vec<u8>>> + use<>)> {
        let file = is_id(id).then(|| File::open(self.path(id)).ok()).flatten()?;
        let size = file.metadata().ok()?.len();
        let pieces = stream::unfold(Some(file), |file| async move {
            let mut file = file?;
            let mut piece = vec![0; PIECE];
            match file.read(&mut piece) {
                Ok(0) => None,
                Ok(count) => {
                    piece.truncate(count);
                    Some((Ok(piece), Some(file)))
                }
                Err(error) => Some((Err(error), None)),
            }
        });
        Some((size, pieces))
    }

    /// Takes only the number and name from the sender, and the size from the disk.
    pub fn check(&self, wanted: Vec<Attachment>) -> Result<Vec<Attachment>, String> {
        if wanted.len() > MOST {
            return Err(format!("A message has at most {MOST} files"));
        }
        let known = |file: Attachment| {
            let size = is_id(&file.id).then(|| fs::metadata(self.path(&file.id)).ok()).flatten()?.len();
            Some(Attachment { name: short_name(&file.name, "file"), size, ..file })
        };
        wanted.into_iter().map(|file| known(file).ok_or("A file is not known, upload it first".into())).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::{plain_name, readable};

    #[test]
    fn names_are_safe_in_a_command() {
        for (name, plain) in [
            ("UnityPlayer.dll", "UnityPlayer.dll"),
            ("a b\"$(id)`.txt", "a_b___id__.txt"),
            (".bashrc", "bashrc"),
            ("--output", "output"),
            ("світ.db", "____.db"),
            ("..", "file"),
        ] {
            assert_eq!(plain_name(name), plain);
        }
    }

    #[test]
    fn sizes_are_readable() {
        assert_eq!([12, 2048, 34_446_256].map(readable), ["12 bytes", "2 KB", "32.9 MB"]);
    }
}
