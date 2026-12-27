use crate::files::{Files, StoredFile};
use crate::images::{Image, Images};
use crate::people::{People, is_name};
use crate::store::{Extras, Kind, Message, Store};
use serde::Deserialize;
use std::fmt::{self, Display, Formatter};
use std::io;
use std::path::Path;
use std::sync::Arc;
use tokio::sync::Mutex;
use tokio::task::{spawn, spawn_blocking};

const LONGEST_TEXT: usize = 32 * 1024;

pub struct Relay {
    pub store: Store,
    pub people: People,
    pub images: Images,
    pub files: Files,
    removal: Mutex<()>,
}

#[derive(Deserialize)]
pub struct Draft {
    pub channel: String,
    pub text: String,
    pub reply_to: Option<u64>,
    #[serde(default)]
    pub images: Vec<Image>,
    #[serde(default)]
    pub files: Vec<StoredFile>,
}

pub enum Refusal {
    Wrong(String),
    Broken(io::Error),
}

impl From<String> for Refusal {
    fn from(problem: String) -> Self {
        Self::Wrong(problem)
    }
}

impl Display for Refusal {
    fn fmt(&self, formatter: &mut Formatter) -> fmt::Result {
        match self {
            Self::Wrong(problem) => problem.fmt(formatter),
            Self::Broken(error) => error.fmt(formatter),
        }
    }
}

pub fn checked_channel(name: &str) -> Result<&str, String> {
    let name = name.trim_start_matches('#');
    if is_name(name) { Ok(name) } else { Err("A channel has 1 to 32 letters, digits, '-', '_' or '.'".into()) }
}

fn checked_text<'a>(text: &'a str, extras: &Extras) -> Result<&'a str, String> {
    match text.trim() {
        "" if extras.is_empty() => Err("The message is empty".into()),
        text if text.len() > LONGEST_TEXT => Err(format!("The message is longer than {LONGEST_TEXT} bytes")),
        text => Ok(text),
    }
}

impl Relay {
    pub fn open(folder: &Path) -> io::Result<Self> {
        Ok(Self {
            store: Store::open(folder)?,
            people: People::open(folder),
            images: Images::open(folder),
            files: Files::open(folder),
            removal: Mutex::new(()),
        })
    }

    pub fn post(&self, from: &str, kind: Kind, draft: Draft) -> Result<Message, Refusal> {
        let channel = checked_channel(&draft.channel)?;
        let extras = Extras { images: self.images.check(draft.images)?, files: self.files.check(draft.files)? };
        let text = checked_text(&draft.text, &extras)?;
        self.store.post(from, kind, channel, text, draft.reply_to, extras).map_err(Refusal::Broken)
    }

    pub async fn remove_channel(self: Arc<Self>, channel: String, by: String) -> io::Result<bool> {
        let removal = spawn(async move {
            let _alone = self.removal.lock().await;
            let relay = self.clone();
            let Some(split) = spawn_blocking(move || relay.store.split(&channel)).await?? else { return Ok(false) };
            self.store.remove(split, &by, &self.images, &self.files).map(|()| true)
        });
        removal.await?
    }
}
