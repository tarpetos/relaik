use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{self, Write};
use std::iter;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::Path;

pub const BACKUPS: &str = "removed";
pub const ID_LENGTH: usize = 32;
const LONGEST_NAME: usize = 100;

pub fn hex(bytes: impl AsRef<[u8]>) -> String {
    bytes.as_ref().iter().map(|byte| format!("{byte:02x}")).collect()
}

pub fn hash(bytes: impl AsRef<[u8]>) -> String {
    hex(Sha256::digest(bytes))
}

pub fn is_id(text: &str) -> bool {
    text.len() == ID_LENGTH && text.bytes().all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

pub fn short_name(name: &str, otherwise: &str) -> String {
    let last = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let clean: String = last.chars().filter(|letter| !letter.is_control()).take(LONGEST_NAME).collect();
    if clean.trim().is_empty() { otherwise.to_owned() } else { clean.trim().to_owned() }
}

pub struct Usage {
    pub count: usize,
    pub bytes: u64,
}

pub fn usage_of(folder: &Path, place_in_backup: &str) -> Usage {
    let entries = |folder: &Path| fs::read_dir(folder).into_iter().flatten().flatten();
    let backups = entries(&folder.with_file_name(BACKUPS)).map(|backup| backup.path().join(place_in_backup));
    let all = iter::once(folder.to_owned()).chain(backups).flat_map(|folder| entries(&folder));
    let files = all.filter_map(|file| file.metadata().ok()).filter(Metadata::is_file);
    let sizes: HashMap<u64, u64> = files.map(|file| (file.ino(), file.len())).collect();
    Usage { count: sizes.len(), bytes: sizes.values().sum() }
}

pub fn create_private(file: &Path) -> io::Result<File> {
    OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(file)
}

pub fn write_private(file: &Path, bytes: &[u8]) -> io::Result<()> {
    let unfinished = file.with_extension("unfinished");
    let mut output = create_private(&unfinished)?;
    output.write_all(bytes)?;
    output.sync_data()?;
    fs::rename(unfinished, file)
}

#[cfg(test)]
mod tests;
