#!/bin/sh
# Copies the program to a Linux server over SSH and starts it there as a service of that user.
# Usage: ./deploy.sh user@server [address:port]
set -eu
cd "$(dirname "$0")"
server=${1:?"Usage: ./deploy.sh user@server [address:port]"}
listen=${2:-}
[ -x out/agent-relay ] || ./build.sh

ssh "$server" 'mkdir -p ~/.local/bin ~/.config/systemd/user'
scp -q out/agent-relay "$server:.local/bin/agent-relay.new"
scp -q deploy/agent-relay.service "$server:.config/systemd/user/agent-relay.service"
[ -z "$listen" ] || echo "AGENT_RELAY_LISTEN=$listen" | ssh "$server" 'cat > ~/.config/agent-relay.env'
ssh "$server" 'set -e
mv ~/.local/bin/agent-relay.new ~/.local/bin/agent-relay
systemctl --user daemon-reload
systemctl --user enable --quiet agent-relay
systemctl --user restart agent-relay
sleep 1
systemctl --user is-active agent-relay
journalctl --user -u agent-relay -n 1 -o cat
[ "$(loginctl show-user "$(id -un)" -P Linger)" = yes ] || echo "Run this once, or the relay stops when you log out: sudo loginctl enable-linger $(id -un)"'
