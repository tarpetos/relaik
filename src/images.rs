use crate::disk::{ID_LENGTH, hash, is_id, short_name, usage_of, write_private};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

pub const LARGEST: usize = 5 * 1024 * 1024;
pub const MOST: usize = 4;
pub const TYPES: [(&str, &str); 4] =
    [("png", "image/png"), ("jpg", "image/jpeg"), ("webp", "image/webp"), ("gif", "image/gif")];
const MOST_PIXELS: u64 = 100_000_000;
const LARGEST_FOLDER: u64 = 1024 * 1024 * 1024;
const MOST_STORED: usize = 20_000;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Image {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub width: u32,
    #[serde(default)]
    pub height: u32,
}

pub struct Images {
    folder: PathBuf,
}

fn joined(sum: u32, byte: &u8) -> u32 {
    sum << 8 | u32::from(*byte)
}

fn big(bytes: &[u8]) -> u32 {
    bytes.iter().fold(0, joined)
}

fn little(bytes: &[u8]) -> u32 {
    bytes.iter().rev().fold(0, joined)
}

fn jpeg_size(bytes: &[u8]) -> Option<(u32, u32)> {
    let mut at = 2;
    loop {
        if *bytes.get(at)? != 0xff {
            return None;
        }
        match *bytes.get(at + 1)? {
            0xff => at += 1,
            0x01 | 0xd0..=0xd8 => at += 2,
            0xc4 | 0xc8 | 0xcc | 0x00..=0xbf | 0xd9..=0xfe => {
                at += 2 + (big(bytes.get(at + 2..at + 4)?) as usize).max(2);
            }
            _ => return Some((big(bytes.get(at + 7..at + 9)?), big(bytes.get(at + 5..at + 7)?))),
        }
    }
}

fn webp_size(bytes: &[u8]) -> Option<(u32, u32)> {
    match bytes.get(12..16)? {
        b"VP8X" => Some((little(bytes.get(24..27)?) + 1, little(bytes.get(27..30)?) + 1)),
        b"VP8L" => {
            let bits = little(bytes.get(21..25)?);
            Some(((bits & 0x3fff) + 1, (bits >> 14 & 0x3fff) + 1))
        }
        b"VP8 " => Some((little(bytes.get(26..28)?) & 0x3fff, little(bytes.get(28..30)?) & 0x3fff)),
        _ => None,
    }
}

fn measure(bytes: &[u8]) -> Option<(&'static str, u32, u32)> {
    let (ending, (width, height)) = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") && bytes.get(12..16)? == b"IHDR" {
        ("png", (big(bytes.get(16..20)?), big(bytes.get(20..24)?)))
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        ("jpg", jpeg_size(bytes)?)
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        ("gif", (little(bytes.get(6..8)?), little(bytes.get(8..10)?)))
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12)? == b"WEBP" {
        ("webp", webp_size(bytes)?)
    } else {
        return None;
    };
    (1..=MOST_PIXELS).contains(&(u64::from(width) * u64::from(height))).then_some((ending, width, height))
}

fn type_of(id: &str) -> Option<&'static str> {
    let (name, ending) = id.split_once('.')?;
    let (_, media_type) = TYPES.into_iter().find(|(known, _)| *known == ending)?;
    is_id(name).then_some(media_type)
}

impl Images {
    pub fn open(folder: &Path) -> Self {
        Self { folder: folder.join("images") }
    }

    fn path(&self, id: &str) -> PathBuf {
        self.folder.join(id)
    }

    pub fn move_to(&self, backup: &Path, id: &str) {
        let _ = fs::rename(self.path(id), backup.join(id));
    }

    pub fn link_to(&self, backup: &Path, id: &str) {
        let _ = fs::hard_link(self.path(id), backup.join(id));
    }

    fn has_room(&self, bytes: usize) -> bool {
        let used = usage_of(&self.folder, "");
        used.count < MOST_STORED && used.bytes + bytes as u64 <= LARGEST_FOLDER
    }

    pub fn save(&self, name: &str, bytes: &[u8]) -> Result<Image, String> {
        let (ending, width, height) = measure(bytes).ok_or("This is not a PNG, JPEG, WebP or GIF image")?;
        let id = format!("{}.{ending}", &hash(bytes)[..ID_LENGTH]);
        if !self.path(&id).exists() {
            if !self.has_room(bytes.len()) {
                return Err("The relay has no room for more images".into());
            }
            fs::create_dir_all(&self.folder)
                .and_then(|()| write_private(&self.path(&id), bytes))
                .map_err(|error| error.to_string())?;
        }
        Ok(Image { id, name: short_name(name, "image"), width, height })
    }

    pub fn load(&self, id: &str) -> Option<(&'static str, Vec<u8>)> {
        let media_type = type_of(id)?;
        Some((media_type, fs::read(self.path(id)).ok()?))
    }

    pub fn check(&self, wanted: Vec<Image>) -> Result<Vec<Image>, String> {
        if wanted.len() > MOST {
            return Err(format!("A message has at most {MOST} images"));
        }
        let known = |image: Image| {
            let (_, bytes) = self.load(&image.id)?;
            let (_, width, height) = measure(&bytes)?;
            Some(Image { name: short_name(&image.name, "image"), width, height, ..image })
        };
        wanted.into_iter().map(|image| known(image).ok_or("An image is not known, upload it first".into())).collect()
    }
}

#[cfg(test)]
mod tests;
