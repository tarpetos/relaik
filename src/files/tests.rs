use super::{plain_name, readable};

#[test]
fn names_are_safe_in_command() {
    for (name, plain) in [
        ("UnityPlayer.dll", "UnityPlayer.dll"),
        ("a b\"$(id)`.txt", "a_b___id__.txt"),
        (".bashrc", "bashrc"),
        ("--output", "output"),
        ("світ.db", "____.db"),
        ("..", "file"),
    ] {
        assert_eq!(plain_name(name), plain);
    }
}

#[test]
fn sizes_are_readable() {
    assert_eq!([12, 2048, 34_446_256].map(readable), ["12 bytes", "2 KB", "32.9 MB"]);
}
