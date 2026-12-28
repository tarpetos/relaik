use crate::disk::{BACKUPS, create_private, write_private};
use crate::files::{Files, StoredFile};
use crate::images::{Image, Images};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::{self, File, OpenOptions, TryLockError};
use std::io::{self, BufRead, BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::watch;
use tokio::time::{Instant, timeout_at};

const FIRST_LOOK: usize = 20;
const ALL: &str = "*";
const MESSAGES: &str = "messages.jsonl";
const UNFINISHED: &str = "messages.unfinished";
const WAKES: usize = 30;
const HOUR: u64 = 3_600_000;
const GAP: &[u8] = b"null\n";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Agent,
    Person,
}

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
    pub files: Vec<StoredFile>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verdict: Option<Verdict>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub verdicts: BTreeMap<String, Verdict>,
}

#[derive(Default)]
pub struct Extras {
    pub images: Vec<Image>,
    pub files: Vec<StoredFile>,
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
pub struct Deletion {
    pub channel: String,
    pub by: String,
}

pub enum Part {
    Newest,
    Before(u64),
    After(u64),
}

pub struct Split {
    channel: String,
    backup: PathBuf,
    kept: File,
    gone: File,
    count: usize,
    end: u64,
}

#[derive(Serialize, Deserialize)]
struct Marks(HashMap<String, u64>);

struct Inner {
    messages: Vec<Option<Message>>,
    deletions: Vec<Deletion>,
    file: File,
    marks_by_reader: HashMap<String, Marks>,
    seen: BTreeMap<String, u64>,
    waiting: HashMap<String, usize>,
    wakes: HashMap<String, Vec<u64>>,
}

pub struct Store {
    inner: Mutex<Inner>,
    folder: PathBuf,
    marks_file: PathBuf,
    changes: watch::Sender<()>,
    is_closing: AtomicBool,
    _lock: File,
}

pub struct Unread {
    pub messages: Vec<Message>,
    pub left: usize,
}

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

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

fn lock(folder: &Path) -> io::Result<File> {
    let lock = File::open(folder)?;
    match lock.try_lock() {
        Ok(()) => Ok(lock),
        Err(TryLockError::WouldBlock) => Err(io::Error::other("Another relay already uses this folder")),
        Err(TryLockError::Error(error)) => Err(error),
    }
}

fn message_in(messages: &[Option<Message>], id: u64) -> Option<&Message> {
    messages.get((id as usize).checked_sub(1)?)?.as_ref()
}

fn names(text: &str, reader: &str) -> bool {
    let is_part = |letter: char| letter.is_ascii_alphanumeric() || "-_./".contains(letter);
    let mut before = ' ';
    text.char_indices().any(|(at, letter)| {
        let is_start = letter == '@' && !is_part(before);
        before = letter;
        let rest = &text[at..];
        let name = rest[letter.len_utf8()..]
            .split(|letter| !is_part(letter))
            .next()
            .unwrap_or_default()
            .trim_end_matches(['.', '/']);
        let mut wanted = [reader, "all"].into_iter().chain(reader.split('/'));
        is_start && wanted.any(|other| other.eq_ignore_ascii_case(name))
    })
}

impl Marks {
    fn at_first_look(messages: &[Option<Message>]) -> Self {
        let first = messages.iter().rev().flatten().nth(FIRST_LOOK - 1);
        Self(HashMap::from([(ALL.to_owned(), first.map_or(0, |message| message.id - 1))]))
    }

    fn mark_in(&self, channel: Option<&str>) -> u64 {
        self.0.get(ALL).max(channel.and_then(|name| self.0.get(name))).copied().unwrap_or(0)
    }

    fn unread<'a>(
        &self,
        messages: &'a [Option<Message>],
        reader: &str,
        channel: Option<&str>,
    ) -> impl Iterator<Item = &'a Message> {
        messages.iter().skip(self.mark_in(channel) as usize).flatten().filter(move |message| {
            channel.is_none_or(|name| message.channel == name)
                && message.from != reader
                && message.id > self.mark_in(Some(&message.channel))
        })
    }

    fn is_news(&self, messages: &[Option<Message>], entry: &Message, end: u64) -> bool {
        let Some(verdict) = entry.verdict else { return true };
        let known = last_verdict(messages, entry, self.mark_in(Some(&entry.channel))).and_then(|last| last.verdict);
        let is_last = last_verdict(messages, entry, end).is_some_and(|last| last.id == entry.id);
        is_last && known.unwrap_or(Verdict::Withdrawn) != verdict
    }
}

fn last_verdict<'a>(messages: &'a [Option<Message>], entry: &Message, end: u64) -> Option<&'a Message> {
    let is_same = |other: &&Message| other.reply_to == entry.reply_to && other.from == entry.from;
    messages[..end as usize].iter().rev().flatten().filter(|other| other.verdict.is_some()).find(is_same)
}

fn judge(messages: &mut [Option<Message>], entry: &Message) {
    let (Some(verdict), Some(id)) = (entry.verdict, entry.reply_to) else { return };
    let Some(message) = messages.get_mut(id as usize - 1).and_then(Option::as_mut) else { return };
    match verdict {
        Verdict::Withdrawn => message.verdicts.remove(&entry.from),
        verdict => message.verdicts.insert(entry.from.clone(), verdict),
    };
}

fn open_messages(folder: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false).mode(0o600).open(folder.join(MESSAGES))
}

fn gone_from(messages: &[Option<Message>], channel: &str) -> Vec<bool> {
    messages.iter().map(|message| message.as_ref().is_some_and(|message| message.channel == channel)).collect()
}

impl Split {
    fn take(&mut self, lines: impl Read, messages: &[bool]) -> io::Result<()> {
        let mut lines = BufReader::new(lines);
        let (mut kept, mut gone) = (BufWriter::new(&self.kept), BufWriter::new(&self.gone));
        let mut line = Vec::new();
        for &is_gone in messages {
            line.clear();
            lines.read_until(b'\n', &mut line)?;
            if is_gone { &mut gone } else { &mut kept }.write_all(&line)?;
            if is_gone {
                kept.write_all(GAP)?;
            }
            self.end += line.len() as u64;
        }
        self.count += messages.len();
        kept.flush()?;
        gone.flush()?;
        self.kept.sync_data()?;
        self.gone.sync_data()
    }
}

impl Message {
    fn new(id: u64, channel: &str, from: &str, kind: Kind) -> Self {
        Self {
            id,
            at: now(),
            channel: channel.to_owned(),
            from: from.to_owned(),
            kind,
            text: String::new(),
            reply_to: None,
            images: Vec::new(),
            files: Vec::new(),
            verdict: None,
            verdicts: BTreeMap::new(),
        }
    }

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
        let lock = lock(folder)?;
        let mut file = open_messages(folder)?;
        let mut messages = load(&mut file)?;
        let entries: Vec<_> = messages.iter().flatten().filter(|entry| entry.verdict.is_some()).cloned().collect();
        entries.iter().for_each(|entry| judge(&mut messages, entry));
        let marks_file = folder.join("positions.json");
        let marks_by_reader: HashMap<String, Marks> =
            fs::read(&marks_file).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
        let mut seen: BTreeMap<String, u64> = marks_by_reader.keys().map(|name| (name.clone(), 0)).collect();
        seen.extend(
            messages.iter().flatten().filter(|old| old.kind == Kind::Agent).map(|old| (old.from.clone(), old.at)),
        );
        let inner = Inner {
            messages,
            deletions: Vec::new(),
            file,
            marks_by_reader,
            seen,
            waiting: HashMap::new(),
            wakes: HashMap::new(),
        };
        Ok(Self {
            inner: Mutex::new(inner),
            folder: folder.to_owned(),
            marks_file,
            changes: watch::Sender::new(()),
            is_closing: AtomicBool::new(false),
            _lock: lock,
        })
    }

    pub fn changes(&self) -> watch::Receiver<()> {
        self.changes.subscribe()
    }

    pub fn close(&self) {
        self.is_closing.store(true, Ordering::Relaxed);
        self.changes.send_replace(());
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
        let message =
            Message { text: text.to_owned(), reply_to, images, files, ..Message::new(id, channel, from, kind) };
        self.append(inner, message)
    }

    pub fn judge(&self, from: &str, about: u64, verdict: Verdict) -> io::Result<bool> {
        let inner = self.inner.lock().unwrap();
        let Some(message) = message_in(&inner.messages, about) else { return Ok(false) };
        if message.verdict.is_some() {
            return Ok(false);
        }
        if message.verdicts.get(from).copied().unwrap_or(Verdict::Withdrawn) == verdict {
            return Ok(true);
        }
        let id = inner.messages.len() as u64 + 1;
        let entry = Message {
            reply_to: Some(about),
            verdict: Some(verdict),
            ..Message::new(id, &message.channel, from, Kind::Person)
        };
        self.append(inner, entry).map(|_| true)
    }

    fn append(&self, mut inner: MutexGuard<Inner>, message: Message) -> io::Result<Message> {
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
        self.changes.send_replace(());
        Ok(message)
    }

    pub fn split(&self, channel: &str) -> io::Result<Option<Split>> {
        let (messages, end) = {
            let mut inner = self.inner.lock().unwrap();
            (gone_from(&inner.messages, channel), inner.file.stream_position()?)
        };
        if !messages.contains(&true) {
            return Ok(None);
        }
        let backup = self.folder.join(BACKUPS).join(format!("{channel}-{}", now()));
        fs::create_dir_all(&backup)?;
        let mut split = Split {
            channel: channel.to_owned(),
            kept: create_private(&self.folder.join(UNFINISHED))?,
            gone: create_private(&backup.join(MESSAGES))?,
            backup,
            count: 0,
            end: 0,
        };
        split.take(File::open(self.folder.join(MESSAGES))?.take(end), &messages)?;
        Ok(Some(split))
    }

    pub fn delete(&self, mut split: Split, by: &str, images: &Images, files: &Files) -> io::Result<()> {
        let mut inner = self.inner.lock().unwrap();
        let later = gone_from(&inner.messages[split.count..], &split.channel);
        let mut lines = File::open(self.folder.join(MESSAGES))?;
        lines.seek(SeekFrom::Start(split.end))?;
        split.take(lines, &later)?;
        fs::rename(self.folder.join(UNFINISHED), self.folder.join(MESSAGES))?;
        let Split { channel, backup, kept, .. } = split;
        inner.file = kept;
        let (mut images_gone, mut files_gone) = (HashSet::new(), HashSet::new());
        for place in &mut inner.messages {
            if let Some(message) = place.take_if(|message| message.channel == channel) {
                images_gone.extend(message.images.into_iter().map(|image| image.id));
                files_gone.extend(message.files.into_iter().map(|file| file.id));
            }
        }
        for message in inner.messages.iter().flatten() {
            message
                .images
                .iter()
                .filter_map(|image| images_gone.take(&image.id))
                .for_each(|id| images.link_to(&backup, &id));
            message
                .files
                .iter()
                .filter_map(|file| files_gone.take(&file.id))
                .for_each(|id| files.link_to(&backup, &id));
        }
        images_gone.iter().for_each(|id| images.move_to(&backup, id));
        files_gone.iter().for_each(|id| files.move_to(&backup, id));
        inner.deletions.push(Deletion { channel, by: by.to_owned() });
        drop(inner);
        self.changes.send_replace(());
        Ok(())
    }

    pub fn deletions(&self) -> usize {
        self.inner.lock().unwrap().deletions.len()
    }

    pub fn deletion(&self, number: usize) -> Option<Deletion> {
        self.inner.lock().unwrap().deletions.get(number).cloned()
    }

    pub fn after(&self, id: u64, limit: usize) -> Vec<Message> {
        let inner = self.inner.lock().unwrap();
        inner.messages.iter().skip(id as usize).flatten().take(limit).cloned().collect()
    }

    pub fn history(&self, channel: Option<&str>, part: Part, limit: usize, search: &str) -> Vec<Message> {
        let words: Vec<String> = search.split_whitespace().map(str::to_lowercase).collect();
        let inner = self.inner.lock().unwrap();
        let wanted = |message: &&Message| {
            message.verdict.is_none()
                && channel.is_none_or(|name| message.channel == name)
                && (words.is_empty() || message.has(&words))
        };
        let count = inner.messages.len();
        let end = match part {
            Part::Newest => count,
            Part::Before(id) => (id.saturating_sub(1) as usize).min(count),
            Part::After(id) => {
                return inner.messages.iter().skip(id as usize).flatten().filter(wanted).take(limit).cloned().collect();
            }
        };
        let mut found: Vec<_> =
            inner.messages[..end].iter().rev().flatten().filter(wanted).take(limit).cloned().collect();
        found.reverse();
        found
    }

    pub fn take_unread(&self, reader: &str, channel: Option<&str>, limit: usize) -> Unread {
        let mut inner = self.inner.lock().unwrap();
        let Inner { messages, marks_by_reader, .. } = &mut *inner;
        let newest = messages.len() as u64;
        let marks = marks_by_reader.entry(reader.to_owned()).or_insert_with(|| Marks::at_first_look(messages));
        let mut unread: Vec<Message> = marks.unread(messages, reader, channel).cloned().collect();
        let left = unread.len().saturating_sub(limit);
        unread.truncate(limit);
        let mark = unread.last().filter(|_| left > 0).map_or(newest, |message| message.id);
        unread.retain(|message| marks.is_news(messages, message, mark));
        if marks.0.insert(channel.unwrap_or(ALL).to_owned(), mark) != Some(mark) {
            let written = serde_json::to_vec(marks_by_reader).map_err(io::Error::from);
            if let Err(error) = written.and_then(|bytes| write_private(&self.marks_file, &bytes)) {
                eprintln!("{}: {error}", self.marks_file.display());
            }
        }
        Unread { messages: unread, left }
    }

    async fn wait_until<T>(
        &self,
        is_enough: impl Fn(&T) -> bool,
        look: impl Fn() -> T,
        reader: &str,
        wait: Duration,
    ) -> T {
        let deadline = Instant::now() + wait;
        let mut changes = self.changes();
        let _waiting = Waiting::begin(self, reader);
        loop {
            changes.borrow_and_update();
            let seen = look();
            if is_enough(&seen)
                || self.is_closing()
                || !matches!(timeout_at(deadline, changes.changed()).await, Ok(Ok(())))
            {
                return seen;
            }
        }
    }

    pub async fn wait_for_unread(&self, reader: &str, channel: Option<&str>, limit: usize, wait: Duration) -> Unread {
        let is_enough = |unread: &Unread| !unread.messages.is_empty() || unread.left > 0;
        self.wait_until(is_enough, || self.take_unread(reader, channel, limit), reader, wait).await
    }

    fn call_for(&self, reader: &str) -> Option<Message> {
        let mut inner = self.inner.lock().unwrap();
        let Inner { messages, marks_by_reader, wakes, .. } = &mut *inner;
        let first_marks;
        let marks = if let Some(marks) = marks_by_reader.get(reader) {
            marks
        } else {
            first_marks = Marks::at_first_look(messages);
            &first_marks
        };
        let wakes = wakes.entry(reader.to_owned()).or_default();
        wakes.retain(|&at| at + HOUR > now());
        let is_rested = wakes.len() < WAKES;
        let is_answer = |id| message_in(messages, id).is_some_and(|message| message.from == reader);
        let newest = messages.len() as u64;
        let call = marks.unread(messages, reader, None).find(|message| {
            (message.kind == Kind::Person || is_rested)
                && (names(&message.text, reader) || message.reply_to.is_some_and(is_answer))
                && marks.is_news(messages, message, newest)
        })?;
        if call.kind == Kind::Agent {
            wakes.push(now());
        }
        Some(call.clone())
    }

    pub async fn wait_for_call(&self, reader: &str, wait: Duration) -> Option<Message> {
        self.wait_until(Option::is_some, || self.call_for(reader), reader, wait).await
    }

    pub fn message(&self, id: u64) -> Option<Message> {
        message_in(&self.inner.lock().unwrap().messages, id).cloned()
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
mod tests;
