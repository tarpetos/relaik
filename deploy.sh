#!/bin/sh
set -eu
cd "$(dirname "$0")"

server=${1:?"Usage: ./deploy.sh user@server [address:port]"}
address=${2:-}

./build.sh

processor=$(ssh "$server" uname -m)
ssh "$server" "cat > relaik.new && chmod +x relaik.new && ./relaik.new install $address && rm relaik.new" \
  < "out/relaik-$processor"
