#!/bin/sh
set -eu
cd "$(dirname "$0")"

server=${1:?"Usage: ./deploy.sh user@server [address:port]"}
address=${2:-}

./build.sh

processor=$(ssh "$server" uname -m)
ssh "$server" "cd \$(mktemp -d) && tar -xz && ./relaik/install.sh $address" < "out/relaik-$processor.tar.gz"
