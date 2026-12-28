import { choose, fillChannelMenu, isUnmade, openNaming } from "./channels.js";
import { conversation } from "../shared/conversation.js";
import { mention, quote, startAnswer } from "./draft.js";
import { goToEnd, isFarFromEnd } from "./list.js";
import { judge } from "./message.js";
import { fillMessageMenu } from "./messages.js";
import { closePanel, fillAgentMenu } from "./panel.js";
import { make } from "../shared/dom.js";
import { complain, copyAndTell } from "./notice.js";
import { isMine, me } from "../shared/people.js";
import { confirmDeletion } from "./deletion.js";
import { closeSearch, openSearch } from "./search.js";

const entry = (picture, text, action, kind) => ({
  picture,
  text,
  action,
  kind,
});

function save(address, name) {
  Object.assign(make("a"), { href: address, download: name }).click();
}

function entriesForChannel(name) {
  const search = async () => {
    if (name !== conversation.channel) await choose(name);
    openSearch("here");
  };
  return [
    name !== conversation.channel &&
      entry("channel", "Open", () => choose(name).catch(complain)),
    entry("find", `Search in #${name}`, search),
    !isUnmade(name) &&
      entry("bin", "Delete channel", () => confirmDeletion(name), "bad"),
  ];
}

function entryForWriter(name) {
  return entry("answer", `Write to @${name}`, () => {
    closePanel();
    closeSearch();
    mention(name);
  });
}

function entriesForSelection({ text, message }) {
  return [
    message && entry("quote", "Quote selection", () => quote(message, text)),
    entry("copy", "Copy selection", () => copyAndTell(text, "Selection")),
  ];
}

function entriesForPart({ file, link, image, code }) {
  if (file)
    return [entry("save", "Save file", () => save(file.address, file.name))];
  if (link) {
    return [
      entry("next", "Open link", () => open(link, "_blank", "noopener")),
      entry("copy", "Copy link", () => copyAndTell(link, "Link")),
    ];
  }
  if (image) {
    return [
      entry("image", "Open image", image.enlarge),
      entry("save", "Save image", () => save(image.address, image.name)),
    ];
  }
  return code
    ? [entry("copy", "Copy code", () => copyAndTell(code, "Code"))]
    : [];
}

function entriesForMessage(message) {
  const mine = message.verdicts?.[me];
  const verdict = (name, text) =>
    message.from !== me &&
    entry(name, mine === name ? `Take back the ${name}` : text, () =>
      judge(message, name),
    );
  return [
    entry("answer", "Answer", () => startAnswer(message)),
    verdict("like", "Like"),
    verdict("dislike", "Dislike"),
    message.text &&
      entry("copy", "Copy message", () => copyAndTell(message.text, "Message")),
    !isMine(message.from) && {
      ...entryForWriter(message.from),
      picture: "bot",
    },
  ];
}

export function entriesForNothing() {
  const { channel } = conversation;
  const everywhere = () => openSearch("everywhere");
  return [
    channel !== null &&
      entry("find", `Search in #${channel}`, () => openSearch("here")),
    entry(channel === null ? "find" : "all", "Search everywhere", everywhere),
    entry("plus", "New channel", openNaming),
    isFarFromEnd() && entry("down", "Go to the end", () => goToEnd("smooth")),
  ];
}

fillChannelMenu(entriesForChannel);
fillAgentMenu((name) => [entryForWriter(name)]);
fillMessageMenu(({ message, selected, ...part }) => [
  ...(selected ? entriesForSelection(selected) : []),
  ...entriesForPart(part),
  ...(message ? entriesForMessage(message) : entriesForNothing()),
]);
