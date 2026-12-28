#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml)
changes=$(awk -v version="[$version]" '/^## / { is_wanted = $2 == version; next } is_wanted' CHANGELOG.md | sed -z 's/\n  / /g')
: "${changes:?"CHANGELOG.md says nothing about $version"}"

gh release create "v$version" \
  --target "$(git rev-parse HEAD)" \
  --title "Relaik $version" \
  --notes "$changes" \
  "out/relaik-x86_64.tar.gz#Relaik for Intel and AMD" \
  "out/relaik-aarch64.tar.gz#Relaik for ARM"
