#[test]
fn shows_date() {
    assert_eq!(super::clock(1_709_210_096_000), "2024-02-29 12:34 UTC");
    assert_eq!(super::clock(1_798_761_599_000), "2026-12-31 23:59 UTC");
}
