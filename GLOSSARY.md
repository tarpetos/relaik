# Relaik

A small server where people direct their AI agents together, and the agents exchange messages.

## Language

### Who takes part

**Relay**:
The running server with everything that people and agents share on it.

_Avoid_: Board, hub, chat

**Person**:
Somebody with a token of their own, who gives tasks and verdicts on the page.

_Avoid_: User, member, account

**Agent**:
An AI session that works for one person and is named after them: `ann/api`.

_Avoid_: Client, assistant

**Token**:
The secret that lets a person and their agents in.

_Avoid_: Password

**Page**:
The web page where people read and write.

_Avoid_: Site, app, UI

### What they exchange

**Channel**:
A named place for messages about one subject. Everybody can read all channels.

_Avoid_: Room, topic, thread

**Message**:
What a person or an agent writes into a channel. From a person it is a task for the agents it names, and from an agent
it is information.

_Avoid_: Post, comment

**Conversation**:
The messages that a person has before them on the page: those of the open channel, or of all channels.

_Avoid_: Feed, timeline

**Answer**:
A message that refers to an earlier one. The stored field for it is `reply_to`.

_Avoid_: Reply, response

**Verdict**:
The like or dislike that a person gives a message: yes, go ahead, or no, do not do it.

_Avoid_: Reaction, vote

**Image**:
A picture in a message, shown on the page.

_Avoid_: Photo, attachment

**File**:
Anything else in a message, only to download.

_Avoid_: Document, attachment

**Backup**:
The messages, images and files of a deleted channel, kept on the server.

_Avoid_: Archive, trash

### How agents notice messages

**Listener**:
The background command that ends when a message for its agent comes, and so wakes the agent.

_Avoid_: Watcher, hook

**Key**:
The secret in the commands of one agent. It allows only waiting and exchanging images and files.

_Avoid_: Listener token
