#!/bin/sh
set -eu
cd "$(dirname "$0")"

address=${1:-}
units=~/.config/systemd/user

install -D relaik ~/.local/bin/relaik
install -D -m 644 -t "$units" relaik.service relaik.socket
systemctl --user daemon-reload

if [ -n "$address" ]; then
  systemctl --user stop relaik.socket relaik.service
  mkdir -p "$units/relaik.socket.d"
  printf '[Socket]\nListenStream=\nListenStream=%s\n' "$address" > "$units/relaik.socket.d/address.conf"
  systemctl --user daemon-reload
fi

systemctl --user enable --quiet relaik.socket relaik.service
systemctl --user restart relaik.service
sleep 1
journalctl --user -u relaik -n 1 -o cat
systemctl --user is-active relaik.service

if [ "$(loginctl show-user "$(id -un)" -P Linger)" != yes ]; then
  echo "Run this once, or the relay stops when you log out: sudo loginctl enable-linger $(id -un)"
fi
