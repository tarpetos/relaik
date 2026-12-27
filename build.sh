#!/bin/sh
# Builds one small static program for every x86-64 Linux, without any library of the system.
set -eu
cd "$(dirname "$0")"
target=x86_64-unknown-linux-musl
rustup target add "$target" >/dev/null 2>&1 || true
cargo build --release --locked --target "$target"
mkdir -p out
folder=$(cargo metadata --no-deps --format-version 1 | sed 's/.*"target_directory":"\([^"]*\)".*/\1/')
cp --remove-destination "$folder/$target/release/agent-relay" out/
ls -l out/agent-relay | awk '{ printf "out/agent-relay, %.2f MB\n", $5 / 1048576 }'
