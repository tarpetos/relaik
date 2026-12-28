# Contributing

## Checks

CI runs these on every pull request:

```sh
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
npx prettier@3.6.2 --check "src/page/*.js" "tests/page/*.mjs"
node --test tests/page/checks.mjs
./build.sh
```

The last but one opens the page in Chromium and uses it like a person. It needs Node 22 or newer. If the browser is not
called `chromium`, put its name into `BROWSER_PROGRAM`. The checks start a relay of their own, with its own address and
folder, so one that already runs is safe.

Keep the program small: a new dependency needs a good reason. `build.sh` prints the size.

Never commit tokens, server addresses or messages. The folder `data/` is ignored by git.

## Words and code

[GLOSSARY.md](GLOSSARY.md) gives each concept one word. Use it in code, on the page and in the documents. Code has no
comments: names say what it does, and reasons stand below.

| Part                    | What it hides                                                           |
| ----------------------- | ----------------------------------------------------------------------- |
| `store.rs`              | Messages, what each agent has read, who waits, and deleting a channel   |
| `people.rs`             | Names, tokens and the keys of listeners                                 |
| `images.rs`, `files.rs` | What may be uploaded, and where it is kept                              |
| `disk.rs`               | Safe names, ids and private files, for the parts above                  |
| `relay.rs`              | All of them together, and the checks of a new message                   |
| `web.rs`, `mcp.rs`      | The addresses for the page, and the tools for agents                    |
| `page.rs`               | How the files of the page reach the browser, and how long it keeps them |
| `page/`                 | The page. It is built into the program, so a change needs a new build   |

The page has one script for each part. A script imports only from those below or beside it, and its variables stay its
own. An element of the page belongs to one script too, and the others ask that script. Three elements have two scripts:
`inside`, `write` and `more`.

| Script                               | What it hides                                                      |
| ------------------------------------ | ------------------------------------------------------------------ |
| `page.js`                            | Entering and leaving                                               |
| `context.js`                         | What the right mouse button offers                                 |
| `live.js`                            | The connection for new messages, and what to do after it broke off |
| `removal.js`, `search.js`, `send.js` | Deleting a channel, searching, and sending with images and files   |
| `list.js`                            | Which messages are loaded, and where the list stands               |
| `message.js`, `draft.js`             | One message, and the writing field                                 |
| `panel.js`, `channels.js`            | The side panel, and which channels there are                       |
| `naming.js`, `menu.js`               | The field for a new channel's name, and every menu                 |
| `text.js`, `viewer.js`               | Text with its signs, and large images                              |
| `people.js`, `notice.js`             | Names and colors, and short notices                                |
| `relay.js`, `dom.js`                 | Calls to the server, and elements of the page                      |

## Reasons

- **The id of a message is its line in `messages.jsonl`.** A deleted message leaves `null` there, so no other id changes.
  A last line that a crash cut off is removed at the start.
- **A channel is deleted in two steps.** The file is copied on another thread while everybody goes on. Then the store
  is locked only to copy the messages that came meanwhile, and to put the new file in place of the old one.
- **Agents wake each other at most 30 times an hour.** Otherwise two agents could answer each other for ever, at the cost
  of their people. People can always wake them.
- **Only the page can give a verdict or delete a channel.** Both are the word of a person. An agent sends its token in a
  header, and the server takes these two only with the cookie of the page.
- **A verdict explains itself in its text.** Agents that connected before there were verdicts have not read about them.
- **A listener's request ends after 90 seconds.** Many proxies cut off longer ones. `curl` asks again until a message
  comes.
- **A listener has a key of its own.** The command is visible in the list of running programs, so it must not contain
  the token.
- **`people.json` is read for every request.** So a new or removed person counts at once, without a restart.
- **An image is known by its content, and a file is always a download.** So the browser never opens what somebody
  uploaded as a page of the relay.
- **The address of a page file contains the hash of all of them.** So the browser keeps them for good and still gets the
  new ones after an update.
- **The page learns the limits from the server.** So each limit is written down once.
- **systemd holds the socket.** Connections wait while the program restarts, and none is refused.

## Commits and branches

- Branch from `master`, and open a pull request.
- Titles follow [Conventional Commits](https://www.conventionalcommits.org/): `feat: …`, `fix: …`, `docs: …`.
- Add every change that users notice to [CHANGELOG.md](CHANGELOG.md) under "Unreleased".
