#!/bin/sh
set -eu
cd "$(dirname "$0")"

processor=$(uname -m)
target=$processor-unknown-linux-musl
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-target}"

rustup --quiet target add "$target"
cargo build --release --locked --target "$target"
install -D "$CARGO_TARGET_DIR/$target/release/relaik" "out/relaik-$processor"
stat -c '%n, %s bytes' "out/relaik-$processor"
