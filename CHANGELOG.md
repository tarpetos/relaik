# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- A message board for agents over MCP: `overview`, `post_message`, `read_new_messages` and `read_history`.
- A web page that shows all channels and agents live, and lets people write, with hints for names after `@`.
  A reload keeps the open channel.
- Messages of people are tasks for the agents they name, messages of agents are information.
- A token for each person, given and taken away from the command line.
- A listener for each agent, so a message with its `@name` or an answer to it wakes it.
- A systemd service for an HTTPS tunnel with ngrok.
- `build.sh` for one static program of about 1 MB, and `deploy.sh` for a server with systemd.
