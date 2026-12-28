use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::os::unix::fs::OpenOptionsExt;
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

pub fn size_of(folder: &Path) -> u64 {
    let files = fs::read_dir(folder).into_iter().flatten().flatten();
    files.filter_map(|file| file.metadata().ok()).filter(|file| file.is_file()).map(|file| file.len()).sum()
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
mod tests {
    use super::{is_id, short_name};

    #[test]
    fn shortens_names() {
        assert_eq!((short_name("../a\n.png", "image"), short_name(" ", "image")), ("a.png".into(), "image".into()));
    }

    #[test]
    fn knows_ids() {
        assert!(is_id(&"a0".repeat(16)));
        for text in ["", "a0", &"A0".repeat(16), &"g0".repeat(16), &"a0".repeat(17)] {
            assert!(!is_id(text), "{text}");
        }
    }
}
