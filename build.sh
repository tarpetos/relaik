#!/bin/sh
set -eu
cd "$(dirname "$0")"

processor=$(uname -m)
target=$processor-unknown-linux-musl
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-target}"

rustup --quiet target add "$target"
cargo build --release --locked --target "$target"

rm -rf out
mkdir out
cp -R package out/relaik
cp LICENSE "$CARGO_TARGET_DIR/$target/release/relaik" out/relaik/
tar -czf "out/relaik-$processor.tar.gz" -C out relaik

stat -c '%n, %s bytes' out/relaik/relaik out/*.tar.gz
