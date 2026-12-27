use crate::people::write_private;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fs::{File, OpenOptions};
use std::io::{self, BufRead, BufReader, Seek, SeekFrom, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::watch;
use tokio::time::{Instant, timeout_at};

/// How many old messages somebody new gets with the first question.
const FIRST_LOOK: u64 = 20;
const ALL: &str = "*";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Agent,
    Person,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Message {
    pub id: u64,
    pub at: u64,
    pub channel: String,
    pub from: String,
    pub kind: Kind,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reply_to: Option<u64>,
}

#[derive(Serialize)]
pub struct Presence {
    pub name: String,
    pub last_seen: u64,
    pub is_waiting: bool,
}

#[derive(Serialize)]
pub struct Channel {
    pub name: String,
    pub messages: usize,
    pub last: u64,
}

struct Inner {
    messages: Vec<Message>,
    file: File,
    read_up_to: HashMap<String, HashMap<String, u64>>,
    seen: BTreeMap<String, u64>,
    waiting: HashMap<String, usize>,
}

pub struct Store {
    inner: Mutex<Inner>,
    positions: PathBuf,
    newest: watch::Sender<u64>,
}

pub struct Unread {
    pub messages: Vec<Message>,
    pub left: usize,
}

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

/// Loads all whole lines. A line that a crash cut off is removed, so the next one starts clean.
fn load(file: &mut File) -> io::Result<Vec<Message>> {
    let mut messages = Vec::new();
    let mut whole = 0;
    let mut reader = BufReader::new(&mut *file);
    let mut line = String::new();
    while reader.read_line(&mut line)? > 0 && line.ends_with('\n') {
        messages.push(serde_json::from_str(&line)?);
        whole += line.len() as u64;
        line.clear();
    }
    file.set_len(whole)?;
    file.seek(SeekFrom::End(0))?;
    Ok(messages)
}

impl Store {
    pub fn open(folder: &Path) -> io::Result<Self> {
        let mut options = OpenOptions::new();
        let mut file = options
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .open(folder.join("messages.jsonl"))?;
        let messages = load(&mut file)?;
        let positions = folder.join("positions.json");
        let read_up_to =
            std::fs::read(&positions).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
        let newest = watch::Sender::new(messages.len() as u64);
        let inner = Inner { messages, file, read_up_to, seen: BTreeMap::new(), waiting: HashMap::new() };
        Ok(Self { inner: Mutex::new(inner), positions, newest })
    }

    pub fn newest(&self) -> watch::Receiver<u64> {
        self.newest.subscribe()
    }

    pub fn see(&self, name: &str) {
        self.inner.lock().unwrap().seen.insert(name.to_owned(), now());
    }

    pub fn post(
        &self,
        from: &str,
        kind: Kind,
        channel: &str,
        text: &str,
        reply_to: Option<u64>,
    ) -> io::Result<Message> {
        let mut inner = self.inner.lock().unwrap();
        let id = inner.messages.len() as u64 + 1;
        let message = Message {
            id,
            at: now(),
            channel: channel.to_owned(),
            from: from.to_owned(),
            kind,
            text: text.to_owned(),
            reply_to: reply_to.filter(|&other| other > 0 && other < id),
        };
        let mut line = serde_json::to_vec(&message)?;
        line.push(b'\n');
        let start = inner.file.stream_position()?;
        if let Err(error) = inner.file.write_all(&line).and_then(|()| inner.file.sync_data()) {
            inner.file.set_len(start)?;
            inner.file.seek(SeekFrom::Start(start))?;
            return Err(error);
        }
        inner.messages.push(message.clone());
        drop(inner);
        self.newest.send_replace(id);
        Ok(message)
    }

    pub fn after(&self, id: u64, limit: usize) -> Vec<Message> {
        let inner = self.inner.lock().unwrap();
        inner.messages.iter().skip(id as usize).take(limit).cloned().collect()
    }

    /// The newest messages before `before`, oldest first.
    pub fn history(&self, channel: Option<&str>, before: Option<u64>, limit: usize) -> Vec<Message> {
        let inner = self.inner.lock().unwrap();
        let end = before.map_or(inner.messages.len(), |id| (id.saturating_sub(1) as usize).min(inner.messages.len()));
        let wanted = |message: &&Message| channel.is_none_or(|name| message.channel == name);
        let mut found: Vec<_> = inner.messages[..end].iter().rev().filter(wanted).take(limit).cloned().collect();
        found.reverse();
        found
    }

    /// Takes the messages that this reader has not had yet, without the reader's own.
    pub fn take_unread(&self, reader: &str, channel: Option<&str>, limit: usize) -> io::Result<Unread> {
        let mut inner = self.inner.lock().unwrap();
        let Inner { messages, read_up_to, .. } = &mut *inner;
        let newest = messages.len() as u64;
        let marks = read_up_to
            .entry(reader.to_owned())
            .or_insert_with(|| HashMap::from([(ALL.to_owned(), newest.saturating_sub(FIRST_LOOK))]));
        let mark_of = |name: &str| marks.get(ALL).max(marks.get(name)).copied().unwrap_or(0);
        let start = channel.map_or(marks.get(ALL).copied().unwrap_or(0), mark_of).min(newest);
        let mut unread: Vec<Message> = messages[start as usize..]
            .iter()
            .filter(|message| channel.is_none_or(|name| message.channel == name))
            .filter(|message| message.from != reader && message.id > mark_of(&message.channel))
            .cloned()
            .collect();
        let left = unread.len().saturating_sub(limit);
        unread.truncate(limit);
        let mark = if left > 0 { unread.last().map_or(start, |message| message.id) } else { newest };
        if marks.insert(channel.unwrap_or(ALL).to_owned(), mark) != Some(mark) {
            write_private(&self.positions, &serde_json::to_vec(read_up_to)?)?;
        }
        Ok(Unread { messages: unread, left })
    }

    pub async fn wait_for_unread(
        &self,
        reader: &str,
        channel: Option<&str>,
        limit: usize,
        wait: Duration,
    ) -> io::Result<Unread> {
        let deadline = Instant::now() + wait;
        let mut newest = self.newest();
        let _waiting = Waiting::begin(self, reader);
        loop {
            newest.borrow_and_update();
            let unread = self.take_unread(reader, channel, limit)?;
            if !unread.messages.is_empty() || !matches!(timeout_at(deadline, newest.changed()).await, Ok(Ok(()))) {
                return Ok(unread);
            }
        }
    }

    pub fn channels(&self) -> Vec<Channel> {
        let inner = self.inner.lock().unwrap();
        let mut found = BTreeMap::<&str, (usize, u64)>::new();
        for message in &inner.messages {
            let entry = found.entry(&message.channel).or_default();
            *entry = (entry.0 + 1, message.at);
        }
        found.into_iter().map(|(name, (messages, last))| Channel { name: name.to_owned(), messages, last }).collect()
    }

    pub fn presences(&self) -> Vec<Presence> {
        let inner = self.inner.lock().unwrap();
        let is_waiting = |name: &str| inner.waiting.contains_key(name);
        inner
            .seen
            .iter()
            .map(|(name, &last_seen)| Presence { name: name.clone(), last_seen, is_waiting: is_waiting(name) })
            .collect()
    }
}

struct Waiting<'a> {
    store: &'a Store,
    name: String,
}

impl<'a> Waiting<'a> {
    fn begin(store: &'a Store, name: &str) -> Self {
        *store.inner.lock().unwrap().waiting.entry(name.to_owned()).or_default() += 1;
        Self { store, name: name.to_owned() }
    }
}

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        let mut inner = self.store.inner.lock().unwrap();
        inner.seen.insert(self.name.clone(), now());
        if let Some(count) = inner.waiting.get_mut(&self.name) {
            *count -= 1;
            if *count == 0 {
                inner.waiting.remove(&self.name);
            }
        }
    }
}
