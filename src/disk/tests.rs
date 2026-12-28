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
