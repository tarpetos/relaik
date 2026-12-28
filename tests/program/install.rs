use crate::test_program::TestProgram;
use std::fs;

const STOP: &str = "systemctl --user stop relaik.socket relaik.service";
const RESTART: &str = "systemctl --user restart relaik.service";

#[test]
fn update_keeps_address_open() {
    let program = TestProgram::in_empty_home("update");
    let address = program.home.join(".config/systemd/user/relaik.socket.d/address.conf");
    program.printed(&["install", "0.0.0.0:7000"]);
    assert!(program.take_system_commands().contains(STOP));
    program.printed(&["install"]);
    let commands = program.take_system_commands();
    assert!(commands.contains(RESTART) && !commands.contains(STOP), "{commands}");
    assert_eq!(fs::read_to_string(address).unwrap(), "[Socket]\nListenStream=\nListenStream=0.0.0.0:7000\n");
    assert!(program.home.join(".local/bin/relaik").exists());
}

#[test]
fn wrong_address_installs_nothing() {
    let program = TestProgram::in_empty_home("wrong-address");
    for address in ["server:7080", "192.0.2.7:7080"] {
        assert!(!program.run(&["install", address]).status.success(), "{address}");
    }
    assert_eq!(program.take_system_commands(), "");
    assert!(!program.home.join(".local/bin").exists());
}
