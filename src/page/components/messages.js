import { conversation } from "../shared/conversation.js";
import { icon, make } from "../shared/dom.js";
import { openMenuBy } from "./menu.js";
import { complain } from "./notice.js";
import { face, isMine, nameTag } from "../shared/people.js";
import { claim } from "../shared/room.js";
import { drawBrief } from "../shared/text.js";
import { choose, isUnmade } from "./channels.js";
import { keepPlace, onMenu, scrollAway, stay, topEdge } from "./list.js";
import {
  cardIn,
  drawMessage,
  messageOn,
  partAt,
  redrawFacts,
} from "./message.js";

const TOGETHER = 10 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const LIT = 1800;
const { room, messages: content } = claim("messages");

let last = null;
let lightTimer = 0;
let entriesFor = () => [];

export function fillMessageMenu(entries) {
  entriesFor = entries;
}

const cardOf = (id) => cardIn(room, id);
const topOf = (id) => cardOf(id).getBoundingClientRect().top;

function messageAt(node) {
  const card = (node.closest ? node : node.parentElement)?.closest("article");
  return card && messageOn(card);
}

function selectedPart() {
  const selection = getSelection();
  const text = selection
    .toString()
    .replace(
      /^(•|\d{1,3}[.)])\n+/gm,
      (_, sign) => `${sign === "•" ? "-" : sign} `,
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!text) return null;
  const [range] = selection.getComposedRanges({ shadowRoots: [room] });
  return { text, message: messageAt(range.startContainer) };
}

function drawStrip(message) {
  const old = conversation.messageOf(message.reply_to);
  const strip = old
    ? make(
        "button.strip",
        face(old.from),
        nameTag(old.from),
        make("span.said", ...drawBrief(old)),
      )
    : make("button.strip", `Answers #${message.reply_to}`);
  if (!old) strip.dataset.missing = message.id;
  strip.onclick = () => jump(message.reply_to).catch(complain);
  return strip;
}

function completeStrips() {
  for (const strip of content.querySelectorAll("[data-missing]")) {
    const message = conversation.messageOf(Number(strip.dataset.missing));
    if (conversation.messageOf(message.reply_to))
      strip.replaceWith(drawStrip(message));
  }
}

function drawDay(at) {
  const day = make("div.day", dayOf(at));
  day.dataset.at = at;
  return day;
}

export function nameDays() {
  for (const day of content.querySelectorAll(".day"))
    day.textContent = dayOf(Number(day.dataset.at));
}

function dayOf(at) {
  const day = new Date(at);
  const isSame = (other) =>
    day.toDateString() === new Date(other).toDateString();
  if (isSame(Date.now())) return "Today";
  if (isSame(Date.now() - DAY)) return "Yesterday";
  return day.toLocaleDateString([], {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

function continues(message, before) {
  const isSame = ["from", "kind", "channel"].every(
    (part) => message[part] === before[part],
  );
  return isSame && message.at - before.at <= TOGETHER;
}

function drawGroup(message, stack) {
  const head = make("div.head", nameTag(message.from));
  if (conversation.channel === null) {
    const place = make("button.place", icon("channel"), message.channel);
    place.title = `Open ${message.channel}`;
    place.onclick = () => choose(message.channel).catch(complain);
    head.append(place);
  }
  return make(
    isMine(message.from) ? "section.group.ours" : "section.group",
    head,
    stack,
  );
}

function drawRun(entries, before) {
  const run = document.createDocumentFragment();
  for (const message of entries) {
    const day = new Date(message.at).toDateString();
    const card = drawMessage(message);
    const isNewDay = day !== before?.day;
    const isFirstNew = message.id === conversation.firstNew;
    let stack = before?.stack;
    if (message.reply_to) card.prepend(drawStrip(message));
    if (isNewDay) run.append(drawDay(message.at));
    if (isFirstNew) {
      content.querySelector(".fresh-line")?.remove();
      run.append(make("div.fresh-line", "New"));
    }
    if (isNewDay || isFirstNew || !continues(message, before.message)) {
      stack = make("div.stack", face(message.from));
      run.append(drawGroup(message, stack));
    }
    stack.append(card);
    before = { message, stack, day, card };
  }
  return { run, end: before };
}

function drawOlderButton() {
  if (!conversation.hasOlder) return [];
  const button = make("button", "Show older messages");
  button.id = "older";
  button.onclick = () => conversation.loadOlder().catch(complain);
  return [button];
}

function drawAll() {
  const { channel, messages } = conversation;
  const { run, end } = drawRun(messages, null);
  const empty = isUnmade(channel)
    ? `Write the first message to create #${channel}`
    : "No messages yet. Write the first one, or connect an agent.";
  last = end;
  content.replaceChildren(...drawOlderButton(), run);
  if (!messages.length) content.append(make("p.empty", empty));
}

function redraw() {
  const edge = topEdge();
  const kept = conversation.messages.find(
    ({ id }) => cardOf(id)?.getBoundingClientRect().bottom > edge,
  );
  keepPlace(drawAll, () => (kept ? topOf(kept.id) : 0));
}

function prepend(older) {
  const { messages } = conversation;
  const stack = cardOf(messages[older.length].id).parentElement;
  const group = stack.parentElement;
  const count = older.length + stack.querySelectorAll("article").length;
  while (content.firstElementChild !== group)
    content.firstElementChild.remove();
  group.remove();
  const { run, end } = drawRun(messages.slice(0, count), null);
  if (count === messages.length) last = end;
  content.prepend(...drawOlderButton(), run);
  completeStrips();
}

function append(newer) {
  content.querySelector(".empty")?.remove();
  const { run, end } = drawRun(newer, last);
  last = end;
  content.append(run);
}

export async function jump(id) {
  const message = await conversation.find(id);
  if (!message) return;
  if (conversation.covers(message)) {
    const card = cardOf(id);
    scrollAway(() => card.scrollIntoView({ block: "center" }));
    lightUp(card);
    return;
  }
  await choose(message.channel);
  if (conversation.covers(message)) await jump(id);
}

function lightUp(card) {
  clearTimeout(lightTimer);
  content.querySelector(".shown")?.classList.remove("shown");
  card.classList.add("shown");
  lightTimer = setTimeout(() => card.classList.remove("shown"), LIT);
}

function openMessageMenu(event) {
  const { target } = event;
  const message = messageAt(target);
  const selected = selectedPart();
  openMenuBy(event, entriesFor({ message, selected, ...partAt(target) }));
}

onMenu(openMessageMenu);
room.addEventListener("contextmenu", openMessageMenu);
conversation.addEventListener("replaced", redraw);
conversation.addEventListener("older", ({ detail: older }) =>
  keepPlace(
    () => prepend(older),
    () => content.getBoundingClientRect().bottom,
  ),
);
conversation.addEventListener("newer", ({ detail: newer }) => {
  append(newer);
  stay();
});
conversation.addEventListener("arrived", ({ detail: message }) => {
  append([message]);
  last.card.classList.add("arrives");
});
conversation.addEventListener("verdict", ({ detail: message }) =>
  redrawFacts(cardOf(message.id), message),
);
new ResizeObserver(stay).observe(content, { box: "border-box" });
