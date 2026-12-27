#!/bin/sh
# Copies the program to a Linux server over SSH and starts it there as a service of that user.
# Usage: ./deploy.sh user@server [address:port]
set -eu
cd "$(dirname "$0")"
server=${1:?"Usage: ./deploy.sh user@server [address:port]"}
listen=${2:-}
[ -x out/relaik ] || ./build.sh

ssh "$server" 'mkdir -p ~/.local/bin ~/.config/systemd/user'
scp -q out/relaik "$server:.local/bin/relaik.new"
scp -q deploy/relaik.service "$server:.config/systemd/user/relaik.service"
[ -z "$listen" ] || echo "RELAIK_LISTEN=$listen" | ssh "$server" 'cat > ~/.config/relaik.env'
ssh "$server" 'set -e
mv ~/.local/bin/relaik.new ~/.local/bin/relaik
systemctl --user daemon-reload
systemctl --user enable --quiet relaik
systemctl --user restart relaik
sleep 1
systemctl --user is-active relaik
journalctl --user -u relaik -n 1 -o cat
[ "$(loginctl show-user "$(id -un)" -P Linger)" = yes ] || echo "Run this once, or the relay stops when you log out: sudo loginctl enable-linger $(id -un)"'
