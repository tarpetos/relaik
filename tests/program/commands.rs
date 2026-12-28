use crate::test_program::TestProgram;

#[test]
fn people_come_and_go() {
    let program = TestProgram::in_empty_folder("people");
    let token = program.printed(&["add", "bob"]);
    assert_eq!(token.trim().len(), 48, "{token}");
    program.printed(&["add", "ann"]);
    assert_eq!(program.printed(&["list"]), "ann\nbob\n");
    assert_ne!(program.printed(&["add", "bob"]), token);
    assert_eq!(program.printed(&["remove", "bob"]), "Removed\n");
    assert_eq!(program.printed(&["remove", "bob"]), "Nobody has this name\n");
    assert_eq!(program.printed(&["list"]), "ann\n");
}

#[test]
fn wrong_name_lets_nobody_in() {
    let program = TestProgram::in_empty_folder("wrong-name");
    assert!(!program.run(&["add", "bad name"]).status.success());
    assert_eq!(program.printed(&["list"]), "");
}

#[test]
fn unknown_command_shows_usage() {
    let program = TestProgram::in_empty_folder("usage");
    assert!(program.printed(&["dance"]).starts_with("relaik serve"));
}
