# Contributing

## Checks

CI runs these on every pull request:

```sh
# the server
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test

# the page and the documents
npx prettier@3.6.2 --check "*.md" "src/page/**/*.js" "tests/page/*.mjs"
node --test tests/page/conversation.mjs tests/page/checks.mjs
```

The last one opens the page in Chromium and uses it like a person. It needs Node 22.7 or newer. If the browser is not
called `chromium`, put its name into `BROWSER_PROGRAM`. The checks start a relay of their own, with its own address and
folder, so one that already runs is safe. `cargo test` needs `curl`, because it runs the command of a listener.

Never commit tokens, server addresses or messages. The folder `data/` is ignored by git.

## From code to server

| Part          | What it does                                                    |
| ------------- | --------------------------------------------------------------- |
| `build.sh`    | Makes the finished program in `out/`, for this kind of computer |
| `deploy.sh`   | Builds your own code, and installs it on a server over SSH      |
| `ci.yml`      | Checks every change                                             |
| `release.yml` | Checks, builds for Intel, AMD and ARM, and publishes            |

You need Rust from [rustup](https://rustup.rs/). To try a change on your server before it is published:

```sh
# the first time, with the address
./deploy.sh user@server 0.0.0.0:7080

# later: the address stays
./deploy.sh user@server
```

The server needs the same kind of processor as your computer.

To try a change only on your computer, give the relay its own folder and address. Git ignores `data/`.

```sh
export RELAIK_DATA=data RELAIK_LISTEN=127.0.0.1:7081
cargo run add ann
cargo run serve
```

Keep the program small: a new dependency needs a good reason. `build.sh` prints the size.

### Publish a version

1. Set the version in `Cargo.toml`, run `cargo build` so that `Cargo.lock` gets it too, and put it above its changes in [CHANGELOG.md](CHANGELOG.md), in place of
   "Unreleased". Merge that.
2. On GitHub, open **Actions**, choose **Release**, and press **Run workflow**.

Nothing is published if a check, a build or a test of the finished program fails. A version is published only once.

## Where a test goes

What a test needs decides its place:

| Kind             | What it needs                                    | Place                                                  |
| ---------------- | ------------------------------------------------ | ------------------------------------------------------ |
| **Logic test**   | One part, called directly                        | Beside that part: `src/store.rs`, `src/store/tests.rs` |
| **Relay test**   | The whole relay in memory, without a network     | `src/tests/`, a file for each topic                    |
| **Program test** | The real program, with its commands and restarts | `tests/program/`                                       |
| **Page test**    | One script of the page, without a browser        | `tests/page/conversation.mjs`                          |
| **Page check**   | The page in a real browser                       | `tests/page/checks.mjs`                                |

Take the first kind that can show the mistake: the higher in the table, the faster. A code file never holds a test.

Relay tests start a `TestRelay` and speak through it: `relay.agent("ann/api").post("general", "hello")`. It lets people in
when a test first names them. A test shows one behavior, and its name says which: `verdicts_stay_after_restart`.

A relay test starts no other program. While that program starts, it keeps the folders of all relays locked for a moment,
and a relay that starts again would find its own folder in use.

Every page check starts a relay of its own with the same few messages, so no check sees the messages of another. A
check that needs a long channel asks for it: `{ path: "/#long", messages: { long: 300 } }`.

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
| `service.rs`            | How the program installs itself, with the systemd units in `service/`   |
| `page.rs`               | How the files of the page reach the browser, and how long it keeps them |
| `page/`                 | The page. It is built into the program, so a change needs a new build   |

The page consists of components: `src/page/components/` has a script for each, and its style beside it, with the rules
for phones. `src/page/shared/` has what several components use, and imports nothing from them. No scripts import each
other in a circle. `index.html`, `index.css` and `index.js` hold the frame: where the components stand, entering and
leaving, and dropping files.

What a component shows stands in a closed room, an element in `index.html` whose name starts with `page-`. A room is a
closed shadow root: no script finds an element inside it, and no style from outside changes one. A script gets its room
with `claim` from `shared/room`, and a second script that claims the same room fails. So a script that needs something
from another component has to ask that component. Hand over data and functions, never an element of a room.

What a person sees of the messages is the conversation. `shared/conversation` knows it and draws nothing: it tells the
components what changed, and they draw it. It asks for messages through a function that it is given, so its tests need
neither a browser nor a relay.

A room links the styles it needs: `shared/base.css` and those of its component. Colors and sizes are variables in
`index.css`, and they reach into every room.

| In `components/` | What it hides                                                    |
| ---------------- | ---------------------------------------------------------------- |
| `channels`       | Which channels there are, the line of them, and naming a new one |
| `context`        | What the right mouse button offers                               |
| `deletion`       | Deleting a channel                                               |
| `draft`          | The writing field                                                |
| `list`           | Where the list stands, and the way back to its end               |
| `messages`       | Drawing the messages in groups, and jumping to one               |
| `message`        | One message                                                      |
| `live`           | The connection to the relay, and what to do after it broke off   |
| `login`          | The form for the token                                           |
| `menu`, `notice` | Every menu, and short notices                                    |
| `panel`          | The side panel                                                   |
| `search`         | Searching                                                        |
| `send`           | Sending with images and files                                    |
| `tab`            | How many messages came while the tab was hidden                  |
| `theme`          | Light, dark, or like the system                                  |
| `viewer`         | Large images                                                     |

| In `shared/`   | What it hides                                                       |
| -------------- | ------------------------------------------------------------------- |
| `conversation` | Which channel is open, which messages are loaded, and which are new |
| `dom`, `relay` | Making elements, and calls to the server                            |
| `file`         | Name and size of a file                                             |
| `people`       | Names, colors, and who is here                                      |
| `room`         | The closed rooms, and which element has the focus                   |
| `text`         | Text with its signs                                                 |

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
- **A listener ends only with a success, and that is always something for the agent to read.** Every error means: ask
  again. So an error page of a proxy or a tunnel wakes nobody, and an invalid listener is told so with a success.
- **A listener has a key of its own.** The command is visible in the list of running programs, so it must not contain
  the token.
- **`people.json` is read for every request.** So a new or removed person counts at once, without a restart.
- **An image is known by its content, and a file is always a download.** So the browser never opens what somebody
  uploaded as a page of the relay.
- **The address of a page file contains the hash of all of them.** So the browser keeps them for good and still gets the
  new ones after an update.
- **The page compares that address with the one the relay names.** So an open page notices an update, and offers to
  reload. It never reloads alone, because somebody may be writing.
- **The page learns the limits from the server.** So each limit is written down once.
- **The page asks the browser to copy, and then looks whether its own text was taken.** Without HTTPS there is only the
  old way of copying, and Safari reports a failure there even when it worked.
- **A menu closes when a person scrolls, not when the list moves.** A new message moves the list too.
- **The program tests also run on the finished program.** `cargo test` makes another one, which goes on after a crash
  that ends the finished one. `RELAIK_PROGRAM` names the program to test.
- **The program installs itself.** So people download one file, and the systemd units always fit the program.
- **One relay locks its folder.** Two of them would write over each other's messages.
- **systemd holds the socket.** Connections wait while the program restarts, and none is refused.

## Commits and branches

- Branch from `master`, and open a pull request.
- Titles follow [Conventional Commits](https://www.conventionalcommits.org/): `feat: …`, `fix: …`, `docs: …`.
- Add every change that users notice to [CHANGELOG.md](CHANGELOG.md) under "Unreleased".
