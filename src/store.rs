use crate::files::{self, Attachment, Files};
use crate::images::{Image, Images};
use crate::people::write_private;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufRead, BufReader, Seek, SeekFrom, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::watch;
use tokio::time::{Instant, timeout_at};

/// How many old messages somebody new gets with the first question.
const FIRST_LOOK: usize = 20;
const ALL: &str = "*";
/// How often other agents may wake an agent in an hour, so two of them cannot answer each other for ever.
const WAKES: usize = 30;
const HOUR: u64 = 3_600_000;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Agent,
    Person,
}

/// What a person thinks of a message.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Verdict {
    Like,
    Dislike,
    Withdrawn,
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
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub images: Vec<Image>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub files: Vec<Attachment>,
    /// Makes this entry a person's verdict on the message in `reply_to`, without a text of its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verdict: Option<Verdict>,
    /// The verdicts that count now, by person.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub verdicts: BTreeMap<String, Verdict>,
}

/// What a message has besides its text.
#[derive(Default)]
pub struct Extras {
    pub images: Vec<Image>,
    pub files: Vec<Attachment>,
}

impl Extras {
    pub fn is_empty(&self) -> bool {
        self.images.is_empty() && self.files.is_empty()
    }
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

#[derive(Clone, Serialize)]
pub struct Removal {
    pub channel: String,
    pub by: String,
}

struct Inner {
    /// The number of a message is its place here, so a removed one leaves a gap.
    messages: Vec<Option<Message>>,
    removals: Vec<Removal>,
    file: File,
    read_up_to: HashMap<String, HashMap<String, u64>>,
    seen: BTreeMap<String, u64>,
    waiting: HashMap<String, usize>,
    woken: HashMap<String, Vec<u64>>,
}

pub struct Store {
    inner: Mutex<Inner>,
    folder: PathBuf,
    positions: PathBuf,
    newest: watch::Sender<u64>,
    is_closing: AtomicBool,
}

pub struct Unread {
    pub messages: Vec<Message>,
    pub left: usize,
}

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

/// Loads all whole lines. A line that a crash cut off is removed, so the next one starts clean.
fn load(file: &mut File) -> io::Result<Vec<Option<Message>>> {
    let mut messages = Vec::new();
    let mut whole = 0;
    let mut reader = BufReader::new(&mut *file);
    let mut line = Vec::new();
    while reader.read_until(b'\n', &mut line)? > 0 && line.ends_with(b"\n") {
        messages.push(serde_json::from_slice(&line)?);
        whole += line.len() as u64;
        line.clear();
    }
    file.set_len(whole)?;
    file.seek(SeekFrom::End(0))?;
    Ok(messages)
}

/// Whether a text has the @name of an agent, of its person, of both, or @all.
fn names(text: &str, reader: &str) -> bool {
    let is_part = |c: char| c.is_ascii_alphanumeric() || "-_./".contains(c);
    let mut before = ' ';
    text.char_indices().any(|(at, c)| {
        let starts = c == '@' && !is_part(before);
        before = c;
        let rest = &text[at..];
        let name = rest[c.len_utf8()..].split(|c| !is_part(c)).next().unwrap_or_default().trim_end_matches(['.', '/']);
        let mut wanted = [reader, "all"].into_iter().chain(reader.split('/'));
        starts && wanted.any(|other| other.eq_ignore_ascii_case(name))
    })
}

/// Where somebody new starts to read.
fn first_look(messages: &[Option<Message>]) -> u64 {
    messages.iter().rev().flatten().nth(FIRST_LOOK - 1).map_or(0, |message| message.id - 1)
}

/// Writes a verdict down at the message that it is about.
fn judge(messages: &mut [Option<Message>], entry: &Message) {
    let (Some(verdict), Some(id)) = (entry.verdict, entry.reply_to) else { return };
    let Some(message) = messages.get_mut(id as usize - 1).and_then(Option::as_mut) else { return };
    match verdict {
        Verdict::Withdrawn => message.verdicts.remove(&entry.from),
        verdict => message.verdicts.insert(entry.from.clone(), verdict),
    };
}

/// Whether this is a message, or a verdict that the person has not changed since.
fn counts(messages: &[Option<Message>], entry: &Message) -> bool {
    let Some(verdict) = entry.verdict else { return true };
    let about = entry.reply_to.and_then(|id| messages.get(id as usize - 1)?.as_ref());
    about.is_some_and(|message| message.verdicts.get(&entry.from).copied().unwrap_or(Verdict::Withdrawn) == verdict)
}

fn open_messages(folder: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false).mode(0o600).open(folder.join("messages.jsonl"))
}

fn lines<'a>(messages: impl IntoIterator<Item = &'a Option<Message>>) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    for message in messages {
        serde_json::to_writer(&mut bytes, message)?;
        bytes.push(b'\n');
    }
    Ok(bytes)
}

impl Message {
    /// Whether every word is somewhere in the text, the writer's name or the name of an image or file.
    fn has(&self, words: &[String]) -> bool {
        let images = self.images.iter().map(|image| image.name.as_str());
        let names = images.chain(self.files.iter().map(|file| file.name.as_str()));
        let all =
            [self.text.as_str(), &self.from].into_iter().chain(names).collect::<Vec<_>>().join("\n").to_lowercase();
        words.iter().all(|word| all.contains(word))
    }
}

impl Store {
    pub fn open(folder: &Path) -> io::Result<Self> {
        let mut file = open_messages(folder)?;
        let mut messages = load(&mut file)?;
        let entries: Vec<_> = messages.iter().flatten().filter(|entry| entry.verdict.is_some()).cloned().collect();
        entries.iter().for_each(|entry| judge(&mut messages, entry));
        let positions = folder.join("positions.json");
        let read_up_to: HashMap<String, HashMap<String, u64>> =
            std::fs::read(&positions).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
        let mut seen: BTreeMap<String, u64> = read_up_to.keys().map(|name| (name.clone(), 0)).collect();
        seen.extend(
            messages.iter().flatten().filter(|old| old.kind == Kind::Agent).map(|old| (old.from.clone(), old.at)),
        );
        let newest = watch::Sender::new(messages.len() as u64);
        let inner = Inner {
            messages,
            removals: Vec::new(),
            file,
            read_up_to,
            seen,
            waiting: HashMap::new(),
            woken: HashMap::new(),
        };
        Ok(Self {
            inner: Mutex::new(inner),
            folder: folder.to_owned(),
            positions,
            newest,
            is_closing: AtomicBool::new(false),
        })
    }

    pub fn newest(&self) -> watch::Receiver<u64> {
        self.newest.subscribe()
    }

    /// Ends all waiting, so the program can stop without cutting off an answer.
    pub fn close(&self) {
        self.is_closing.store(true, Ordering::Relaxed);
        self.newest.send_modify(|_| ());
    }

    pub fn is_closing(&self) -> bool {
        self.is_closing.load(Ordering::Relaxed)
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
        Extras { images, files }: Extras,
    ) -> io::Result<Message> {
        let inner = self.inner.lock().unwrap();
        let id = inner.messages.len() as u64 + 1;
        let message = Message {
            id,
            at: now(),
            channel: channel.to_owned(),
            from: from.to_owned(),
            kind,
            text: text.to_owned(),
            reply_to: reply_to.filter(|&other| other > 0 && other < id),
            images,
            files,
            verdict: None,
            verdicts: BTreeMap::new(),
        };
        self.append(inner, message)
    }

    /// Notes what a person thinks of a message. The entry reaches agents and pages like a message. False if there is no
    /// such message.
    pub fn judge(&self, from: &str, about: u64, verdict: Verdict) -> io::Result<bool> {
        let inner = self.inner.lock().unwrap();
        let place = (about as usize).checked_sub(1);
        let Some(message) = place.and_then(|place| inner.messages.get(place)?.as_ref()) else { return Ok(false) };
        if message.verdict.is_some() {
            return Ok(false);
        }
        if message.verdicts.get(from).copied().unwrap_or(Verdict::Withdrawn) == verdict {
            return Ok(true);
        }
        let entry = Message {
            id: inner.messages.len() as u64 + 1,
            at: now(),
            channel: message.channel.clone(),
            from: from.to_owned(),
            kind: Kind::Person,
            text: String::new(),
            reply_to: Some(about),
            images: Vec::new(),
            files: Vec::new(),
            verdict: Some(verdict),
            verdicts: BTreeMap::new(),
        };
        self.append(inner, entry).map(|_| true)
    }

    fn append(&self, mut inner: MutexGuard<Inner>, message: Message) -> io::Result<Message> {
        let id = message.id;
        let mut line = serde_json::to_vec(&message)?;
        line.push(b'\n');
        let start = inner.file.stream_position()?;
        if let Err(error) = inner.file.write_all(&line).and_then(|()| inner.file.sync_data()) {
            inner.file.set_len(start)?;
            inner.file.seek(SeekFrom::Start(start))?;
            return Err(error);
        }
        judge(&mut inner.messages, &message);
        inner.messages.push(Some(message.clone()));
        drop(inner);
        self.newest.send_replace(id);
        Ok(message)
    }

    /// Removes a channel for everybody. Its messages, images and files move into a folder under "removed".
    pub fn remove_channel(&self, channel: &str, by: &str, images: &Images, files: &Files) -> io::Result<bool> {
        let mut inner = self.inner.lock().unwrap();
        let is_gone = |message: &&Option<Message>| message.as_ref().is_some_and(|message| message.channel == channel);
        let gone: Vec<_> = inner.messages.iter().filter(is_gone).cloned().collect();
        if gone.is_empty() {
            return Ok(false);
        }
        let kept: Vec<_> =
            inner.messages.iter().map(|message| message.clone().filter(|message| message.channel != channel)).collect();
        let backup = self.folder.join("removed").join(format!("{channel}-{}", now()));
        fs::create_dir_all(&backup)?;
        write_private(&backup.join("messages.jsonl"), &lines(&gone)?)?;
        write_private(&self.folder.join("messages.jsonl"), &lines(&kept)?)?;
        inner.file = open_messages(&self.folder)?;
        inner.file.seek(SeekFrom::End(0))?;
        inner.messages = kept;
        inner.removals.push(Removal { channel: channel.to_owned(), by: by.to_owned() });
        let images_of = |messages: &[Option<Message>]| -> HashSet<String> {
            messages.iter().flatten().flat_map(|message| &message.images).map(|image| image.id.clone()).collect()
        };
        for id in images_of(&gone).difference(&images_of(&inner.messages)) {
            let _ = fs::rename(images.path(id), backup.join(id));
        }
        let files_of = |messages: &[Option<Message>]| -> HashSet<String> {
            messages.iter().flatten().flat_map(|message| &message.files).map(|file| file.id.clone()).collect()
        };
        let lost: Vec<_> = files_of(&gone).difference(&files_of(&inner.messages)).cloned().collect();
        if !lost.is_empty() {
            fs::create_dir_all(backup.join(files::FOLDER))?;
        }
        for id in lost {
            let _ = fs::rename(files.path(&id), backup.join(files::FOLDER).join(&id));
        }
        let newest = inner.messages.len() as u64;
        drop(inner);
        self.newest.send_replace(newest);
        Ok(true)
    }

    pub fn removals(&self) -> usize {
        self.inner.lock().unwrap().removals.len()
    }

    pub fn removal(&self, number: usize) -> Option<Removal> {
        self.inner.lock().unwrap().removals.get(number).cloned()
    }

    pub fn after(&self, id: u64, limit: usize) -> Vec<Message> {
        let inner = self.inner.lock().unwrap();
        inner.messages.iter().skip(id as usize).flatten().take(limit).cloned().collect()
    }

    /// The newest messages before `before` that have all words of `search`, oldest first.
    pub fn history(&self, channel: Option<&str>, before: Option<u64>, limit: usize, search: &str) -> Vec<Message> {
        let words: Vec<String> = search.split_whitespace().map(str::to_lowercase).collect();
        let inner = self.inner.lock().unwrap();
        let end = before.map_or(inner.messages.len(), |id| (id.saturating_sub(1) as usize).min(inner.messages.len()));
        let wanted = |message: &&Message| {
            message.verdict.is_none()
                && channel.is_none_or(|name| message.channel == name)
                && (words.is_empty() || message.has(&words))
        };
        let mut found: Vec<_> =
            inner.messages[..end].iter().rev().flatten().filter(wanted).take(limit).cloned().collect();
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
            .or_insert_with(|| HashMap::from([(ALL.to_owned(), first_look(messages))]));
        let mark_of = |name: &str| marks.get(ALL).max(marks.get(name)).copied().unwrap_or(0);
        let start = channel.map_or(marks.get(ALL).copied().unwrap_or(0), mark_of).min(newest);
        let mut unread: Vec<Message> = messages[start as usize..]
            .iter()
            .flatten()
            .filter(|message| channel.is_none_or(|name| message.channel == name))
            .filter(|message| message.from != reader && message.id > mark_of(&message.channel))
            .filter(|message| counts(messages, message))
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
            if !unread.messages.is_empty()
                || self.is_closing()
                || !matches!(timeout_at(deadline, newest.changed()).await, Ok(Ok(())))
            {
                return Ok(unread);
            }
        }
    }

    /// Finds an unread message that is meant for this agent: with its name, or an answer to it. Leaves it unread.
    fn call_for(&self, reader: &str) -> Option<Message> {
        let mut inner = self.inner.lock().unwrap();
        let Inner { messages, read_up_to, woken, .. } = &mut *inner;
        let newest = messages.len() as u64;
        let marks = read_up_to.get(reader);
        let mark = |name: &str| marks.and_then(|marks| marks.get(name)).copied().unwrap_or(0);
        let start = if marks.is_some() { mark(ALL) } else { first_look(messages) };
        let wakes = woken.entry(reader.to_owned()).or_default();
        wakes.retain(|&at| at + HOUR > now());
        let is_rested = wakes.len() < WAKES;
        let is_answer = |id: u64| {
            messages.get(id as usize - 1).and_then(Option::as_ref).is_some_and(|message| message.from == reader)
        };
        let call = messages[start.min(newest) as usize..].iter().flatten().find(|message| {
            message.from != reader
                && message.id > mark(&message.channel)
                && counts(messages, message)
                && (message.kind == Kind::Person || is_rested)
                && (names(&message.text, reader) || message.reply_to.is_some_and(is_answer))
        })?;
        if call.kind == Kind::Agent {
            wakes.push(now());
        }
        Some(call.clone())
    }

    pub async fn wait_for_call(&self, reader: &str, wait: Duration) -> Option<Message> {
        let deadline = Instant::now() + wait;
        let mut newest = self.newest();
        let _waiting = Waiting::begin(self, reader);
        loop {
            newest.borrow_and_update();
            let call = self.call_for(reader);
            if call.is_some()
                || self.is_closing()
                || !matches!(timeout_at(deadline, newest.changed()).await, Ok(Ok(())))
            {
                return call;
            }
        }
    }

    pub fn message(&self, id: u64) -> Option<Message> {
        self.inner.lock().unwrap().messages.get((id as usize).checked_sub(1)?)?.clone()
    }

    pub fn channels(&self) -> Vec<Channel> {
        let inner = self.inner.lock().unwrap();
        let mut found = BTreeMap::<&str, (usize, u64)>::new();
        for message in inner.messages.iter().flatten().filter(|message| message.verdict.is_none()) {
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
        let mut inner = store.inner.lock().unwrap();
        inner.seen.insert(name.to_owned(), now());
        *inner.waiting.entry(name.to_owned()).or_default() += 1;
        drop(inner);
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

#[cfg(test)]
mod tests {
    use super::names;

    #[test]
    fn knows_who_is_meant() {
        for text in ["@ann/api hi", "ask @api.", "(@Ann)", "hi @all!", "@bob @api"] {
            assert!(names(text, "ann/api"), "{text}");
        }
        for text in ["ann/api", "me@api", "@apis", "@bob/api", "@", "\u{457}@", "@ann/web"] {
            assert!(!names(text, "ann/api"), "{text}");
        }
    }
}
