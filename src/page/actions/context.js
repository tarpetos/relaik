import { choose, current, isUnmade } from "../parts/channels.js";
import { mention, quote, startAnswer } from "../parts/draft.js";
import { goToEnd, isFarFromEnd, messageAt } from "../parts/list.js";
import { judge } from "../parts/message.js";
import { openNaming } from "../parts/naming.js";
import { closePanel } from "../parts/panel.js";
import { $, make } from "../tools/dom.js";
import { openMenu, openMenuAt } from "../tools/menu.js";
import { complain, copyAndTell } from "../tools/notice.js";
import { isMine, me } from "../tools/people.js";
import { confirmRemoval } from "./removal.js";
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

function selectedText(selection) {
  if (selection.isCollapsed) return "";
  const text = selection
    .toString()
    .replace(
      /^(•|\d{1,3}[.)])\n+/gm,
      (_, sign) => `${sign === "•" ? "-" : sign} `,
    );
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

function entriesForChannel(name) {
  const search = async () => {
    if (name !== current) await choose(name);
    openSearch("here");
  };
  return [
    name !== current &&
      entry("channel", "Open", () => choose(name).catch(complain)),
    entry("find", `Search in #${name}`, search),
    !isUnmade(name) &&
      entry("bin", "Delete channel", () => confirmRemoval(name), "bad"),
  ];
}

function entryForWriter(name) {
  return entry("answer", `Write to @${name}`, () => {
    closePanel();
    closeSearch();
    mention(name);
  });
}

function entriesForSelection() {
  const selection = getSelection();
  const text = selectedText(selection);
  if (!text) return [];
  const message = messageAt(selection.getRangeAt(0).startContainer);
  return [
    message && entry("quote", "Quote selection", () => quote(message, text)),
    entry("copy", "Copy selection", () => copyAndTell(text, "Selection")),
  ];
}

function entriesForPart(target) {
  const paper = target.closest(".paper");
  const link = target.closest("a");
  const picture = target.closest(".picture");
  const code = target.closest(".block")?.querySelector("pre");
  if (paper) return [entry("save", "Save file", () => paper.click())];
  if (link) {
    return [
      entry("next", "Open link", () => open(link.href, "_blank", "noopener")),
      entry("copy", "Copy link", () => copyAndTell(link.href, "Link")),
    ];
  }
  if (picture) {
    const { src, alt } = picture.firstElementChild;
    return [
      entry("image", "Open image", () => picture.click()),
      entry("save", "Save image", () => save(src, alt)),
    ];
  }
  return code
    ? [entry("copy", "Copy code", () => copyAndTell(code.textContent, "Code"))]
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

function entriesForNothing() {
  const everywhere = () => openSearch("everywhere");
  return [
    current !== null &&
      entry("find", `Search in #${current}`, () => openSearch("here")),
    entry(current === null ? "find" : "all", "Search everywhere", everywhere),
    entry("plus", "New channel", openNaming),
    isFarFromEnd() && entry("down", "Go to the end", () => goToEnd("smooth")),
  ];
}

function entriesFor(target) {
  const channel = target.closest(".stop .channel")?.dataset.name;
  const agent = target.closest(".agent, .owner")?.dataset.name;
  if (channel) return entriesForChannel(channel);
  if (agent) return [entryForWriter(agent)];
  const message = messageAt(target);
  return [
    ...entriesForSelection(),
    ...entriesForPart(target),
    ...(message ? entriesForMessage(message) : entriesForNothing()),
  ];
}

$("more").onclick = () =>
  openMenuAt($("more"), entriesForChannel(current), { gap: 4, about: current });

document.addEventListener("contextmenu", (event) => {
  const { target, clientX, clientY, shiftKey } = event;
  if (shiftKey || target.closest("input, textarea, #login, dialog")) return;
  event.preventDefault();
  const { left, top } = target.getBoundingClientRect();
  const isByKeyboard = !clientX && !clientY;
  openMenu(
    entriesFor(target),
    isByKeyboard
      ? { left: left + 8, top: top + 8 }
      : { left: clientX, top: clientY },
  );
});
