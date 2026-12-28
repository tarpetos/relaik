use super::{Extras, Kind, Message, Part, Store, names};
use crate::files::Files;
use crate::images::Images;
use crate::tests::test_folder::TestFolder;
use std::fs;
use std::io::Write;
use std::time::Duration;

fn post(store: &Store, from: &str, channel: &str, text: &str) -> Message {
    let kind = if from.contains('/') { Kind::Agent } else { Kind::Person };
    store.post(from, kind, channel, text, None, Extras::default()).unwrap()
}

#[test]
fn keeps_messages_and_positions_after_crash() {
    let folder = TestFolder::new();
    let store = Store::open(&folder).unwrap();
    post(&store, "ann", "a", "first");
    assert_eq!(store.take_unread("bob", None, 10).messages.len(), 1);
    drop(store);
    let mut file = fs::OpenOptions::new().append(true).open(folder.join("messages.jsonl")).unwrap();
    file.write_all(b"{\"id\":2,\"at\":1,\"text\":\"\xd1").unwrap();
    let store = Store::open(&folder).unwrap();
    assert_eq!(store.post("ann", Kind::Person, "a", "second", Some(1), Extras::default()).unwrap().id, 2);
    drop(store);
    let store = Store::open(&folder).unwrap();
    assert!(store.presences().iter().any(|agent| agent.name == "bob" && agent.last_seen == 0));
    let unread = store.take_unread("bob", None, 10).messages;
    assert_eq!((unread.len(), unread[0].text.as_str(), unread[0].reply_to), (1, "second", Some(1)));
}

#[test]
fn somebody_new_sees_what_deletion_left() {
    let folder = TestFolder::new();
    let store = Store::open(&folder).unwrap();
    post(&store, "ann", "kept", "first");
    (0..30).for_each(|_| drop(post(&store, "ann", "noise", "x")));
    assert_eq!(store.take_unread("bob", None, 100).messages.len(), 20);
    let split = store.split("noise").unwrap().unwrap();
    store.delete(split, "ann", &Images::open(&folder), &Files::open(&folder)).unwrap();
    assert_eq!(store.take_unread("eve", None, 100).messages[0].text, "first");
}

#[test]
fn deletion_keeps_messages_that_come_meanwhile() {
    let folder = TestFolder::new();
    let store = Store::open(&folder).unwrap();
    let post = |channel, text| post(&store, "ann", channel, text).id;
    for (channel, text) in [("kept", "first"), ("old", "second")] {
        post(channel, text);
    }
    assert!(store.split("unknown").unwrap().is_none());
    let split = store.split("old").unwrap().unwrap();
    for (channel, text) in [("kept", "third"), ("old", "fourth")] {
        post(channel, text);
    }
    store.delete(split, "ann", &Images::open(&folder), &Files::open(&folder)).unwrap();
    assert_eq!(post("kept", "fifth"), 5);
    let texts = |store: &Store| {
        store.history(None, Part::Newest, 10, "").iter().map(|message| message.text.clone()).collect::<Vec<_>>()
    };
    assert_eq!(texts(&store), ["first", "third", "fifth"]);
    drop(store);
    assert_eq!(texts(&Store::open(&folder).unwrap()), ["first", "third", "fifth"]);
    let backup = fs::read_to_string(folder.only_backup().join("messages.jsonl")).unwrap();
    assert_eq!(backup.lines().count(), 2);
    assert!(backup.contains("second") && backup.contains("fourth"));
}

#[test]
fn searches_one_channel_or_all() {
    let folder = TestFolder::new();
    let store = Store::open(&folder).unwrap();
    for (from, channel, text) in
        [("ann", "a", "Світ готовий"), ("bob", "b", "світ і сервер"), ("bob", "b", "100% done"), ("eve", "a", "server")]
    {
        post(&store, from, channel, text);
    }
    let part_of = |channel, part, limit, search| {
        store.history(channel, part, limit, search).iter().map(|message| message.id).collect::<Vec<_>>()
    };
    let find =
        |channel, before: Option<u64>, search| part_of(channel, before.map_or(Part::Newest, Part::Before), 10, search);
    assert_eq!(find(None, None, "СВІТ"), [1, 2]);
    assert_eq!(find(Some("b"), None, "світ"), [2]);
    assert_eq!(find(None, None, " сервер  світ "), [2]);
    assert_eq!(find(None, Some(3), "bob"), [2]);
    assert_eq!(find(None, None, "0%"), [3]);
    assert!(find(None, None, "світ nowhere").is_empty());
    assert_eq!(find(None, None, " "), [1, 2, 3, 4]);
    assert_eq!(part_of(None, Part::After(1), 2, ""), [2, 3]);
    assert_eq!(part_of(Some("a"), Part::After(1), 10, ""), [4]);
    assert!(part_of(None, Part::After(99), 10, "").is_empty());
}

#[test]
fn gives_every_message_once() {
    let folder = TestFolder::new();
    let store = Store::open(&folder).unwrap();
    store.take_unread("bob", None, 10);
    for number in 0..25 {
        let channel = if number % 2 == 0 { "even" } else { "odd" };
        post(&store, "ann/api", channel, &number.to_string());
    }
    let odd = store.take_unread("bob", Some("odd"), 100);
    assert_eq!((odd.messages.len(), odd.left), (12, 0));
    let first = store.take_unread("bob", None, 5);
    assert_eq!((first.messages.len(), first.left), (5, 8));
    let rest = store.take_unread("bob", None, 100);
    assert_eq!((rest.messages.len(), rest.left), (8, 0));
    assert!(rest.messages.iter().all(|message| message.channel == "even"));
    assert!(store.take_unread("bob", None, 100).messages.is_empty());
}

#[tokio::test(start_paused = true)]
async fn agents_cannot_wake_each_other_for_ever() {
    let folder = TestFolder::new();
    let store = Store::open(&folder).unwrap();
    let wait = Duration::from_secs(1);
    let shows = async { store.presences().iter().any(|agent| agent.name == "ann/api" && agent.is_waiting) };
    assert!(tokio::join!(store.wait_for_call("ann/api", wait), shows).1);
    let mut wakes = 0;
    for _ in 0..100 {
        post(&store, "bob/web", "a", "@api thanks");
        wakes += usize::from(store.wait_for_call("ann/api", wait).await.is_some());
        store.take_unread("ann/api", None, 100);
    }
    assert_eq!(wakes, 30);
    post(&store, "bob", "a", "@api stop");
    assert!(store.wait_for_call("ann/api", wait).await.is_some());
}

#[test]
fn knows_who_is_meant() {
    for text in ["@ann/api hi", "ask @api.", "(@Ann)", "hi @all!", "@bob @api"] {
        assert!(names(text, "ann/api"), "{text}");
    }
    for text in ["ann/api", "me@api", "@apis", "@bob/api", "@", "\u{457}@", "@ann/web"] {
        assert!(!names(text, "ann/api"), "{text}");
    }
}

#[test]
fn folder_takes_only_one_store() {
    let folder = TestFolder::new();
    let store = Store::open(&folder).unwrap();
    assert!(Store::open(&folder).is_err());
    drop(store);
    assert!(Store::open(&folder).is_ok());
}

#[test]
fn full_disk_loses_no_unread_message() {
    let folder = TestFolder::new();
    let store = Store::open(&folder).unwrap();
    post(&store, "ann", "a", "first");
    fs::create_dir(folder.join("positions.unfinished")).unwrap();
    assert_eq!(store.take_unread("bob", None, 10).messages[0].text, "first");
}
