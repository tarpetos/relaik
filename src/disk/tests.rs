use super::{BACKUPS, is_id, short_name, usage_of};
use crate::tests::test_folder::TestFolder;
use std::fs;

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

#[test]
fn file_kept_in_backup_too_counts_once() {
    let folder = TestFolder::new();
    let (files, backup) = (folder.join("files"), folder.join(BACKUPS).join("old/files"));
    fs::create_dir_all(&files).unwrap();
    fs::create_dir_all(&backup).unwrap();
    fs::write(files.join("shared"), "12345").unwrap();
    fs::hard_link(files.join("shared"), backup.join("shared")).unwrap();
    fs::write(backup.join("other"), "123").unwrap();
    let usage = usage_of(&files, "files");
    assert_eq!((usage.count, usage.bytes), (2, 8));
}
