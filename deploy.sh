#!/bin/sh
# Copies the program to a Linux server over SSH and starts it there as a service of that user.
# Usage: ./deploy.sh user@server [address:port]
set -eu
cd "$(dirname "$0")"
server=${1:?"Usage: ./deploy.sh user@server [address:port]"}
listen=${2:-}
[ -x out/relaik ] || ./build.sh

ssh "$server" 'mkdir -p ~/.local/bin ~/.config/systemd/user/relaik.socket.d'
scp -q out/relaik "$server:.local/bin/relaik.new"
scp -q deploy/relaik.service deploy/relaik.socket "$server:.config/systemd/user/"
[ -z "$listen" ] || printf '[Socket]\nListenStream=\nListenStream=%s\n' "$listen" |
  ssh "$server" 'cat > ~/.config/systemd/user/relaik.socket.d/address.conf.new'
# systemd keeps the address open. Connections wait during a restart, and none is refused.
ssh "$server" 'set -e
units=~/.config/systemd/user
address=$units/relaik.socket.d/address.conf
old=$(sed -n "s/^RELAIK_LISTEN=//p" ~/.config/relaik.env 2>/dev/null || true)
if [ -e "$address.new" ]; then mv "$address.new" "$address"
elif [ -n "$old" ] && [ ! -e "$address" ]; then printf "[Socket]\nListenStream=\nListenStream=%s\n" "$old" > "$address"
fi
mv ~/.local/bin/relaik.new ~/.local/bin/relaik
systemctl --user daemon-reload
systemctl --user enable --quiet relaik.socket relaik
wanted=$(systemctl --user cat relaik.socket | sed -n "s/^ListenStream=//p" | tail -1)
if systemctl --user show -P Listen relaik.socket | grep -qF "$wanted " && systemctl --user is-active -q relaik.socket
then systemctl --user restart relaik
else systemctl --user stop relaik relaik.socket; systemctl --user start relaik.socket relaik
fi
sleep 1
systemctl --user is-active relaik
journalctl --user -u relaik -n 1 -o cat
[ "$(loginctl show-user "$(id -un)" -P Linger)" = yes ] || echo "Run this once, or the relay stops when you log out: sudo loginctl enable-linger $(id -un)"'
