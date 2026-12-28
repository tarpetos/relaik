import { focusStill, icon, make } from "../shared/dom.js";
import { openMenuBy } from "./menu.js";
import { complain } from "./notice.js";
import { face, isMine, nameTag } from "../shared/people.js";
import { askMessages } from "../shared/relay.js";
import { claim } from "../shared/room.js";
import { drawBrief } from "../shared/text.js";
import {
  choose,
  countUnseen,
  current,
  isUnmade,
  onChoose,
} from "./channels.js";
import {
  cardIn,
  drawMessage,
  idOf,
  isOwn,
  partAt,
  redrawFacts,
} from "./message.js";

const PAGE_SIZE = 60;
const NEAR_EDGE = 800;
const AT_END = 4;
const FAR = 120;
const TOGETHER = 10 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const LIT = 1800;
const { room, stage, list, messages: content, end } = claim("list");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const arrivals = new Set();

let messages = [];
let last = null;
let hasOlder = false;
let hasNewer = false;
let turn = 0;
let loaded;
let olderLoad = null;
let newerLoad = null;

let follows = true;
let newCount = 0;
let lightTimer = 0;
let firstNew = null;
let lastTop = 0;
let lastSize = "";
let entriesFor = () => [];

export function fillMessageMenu(entries) {
  entriesFor = entries;
}

const cardOf = (id) => cardIn(room, id);

function messageOf(id, among = messages) {
  return among.find((message) => message.id === id);
}

function messageAt(node) {
  const card = (node.closest ? node : node.parentElement)?.closest("article");
  return card ? messageOf(idOf(card)) : undefined;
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

export const isLoaded = () => loaded === current;
export const shownChannels = () =>
  new Set(messages.map((message) => message.channel));

function drawStrip(message) {
  const old = messageOf(message.reply_to);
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
    const message = messageOf(Number(strip.dataset.missing));
    if (messageOf(message.reply_to)) strip.replaceWith(drawStrip(message));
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
  if (current === null) {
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
    const isFirstNew = message.id === firstNew;
    let stack = before?.stack;
    if (message.reply_to) card.prepend(drawStrip(message));
    if (isNewDay) run.append(drawDay(message.at));
    if (isFirstNew) run.append(make("div.fresh-line", "New"));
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
  if (!hasOlder) return [];
  const button = make("button", "Show older messages");
  button.id = "older";
  button.onclick = () => loadOlder().catch(complain);
  return [button];
}

function drawAll() {
  const { run, end } = drawRun(messages, null);
  const empty = isUnmade(current)
    ? `Write the first message to create #${current}`
    : "No messages yet. Write the first one, or connect an agent.";
  last = end;
  content.replaceChildren(...drawOlderButton(), run);
  if (!messages.length) content.append(make("p.empty", empty));
}

function prepend(older) {
  const stack = cardOf(messages[0].id).parentElement;
  const group = stack.parentElement;
  const count = stack.querySelectorAll("article").length;
  while (content.firstElementChild !== group)
    content.firstElementChild.remove();
  group.remove();
  const redrawn = messages.slice(0, count);
  const isWhole = count === messages.length;
  messages = [...older, ...messages];
  const { run, end } = drawRun([...older, ...redrawn], null);
  if (isWhole) last = end;
  content.prepend(...drawOlderButton(), run);
  completeStrips();
}

function append(newer) {
  messages.push(...newer);
  const { run, end } = drawRun(newer, last);
  last = end;
  content.append(run);
}

const leftBelow = () => list.scrollHeight - list.clientHeight - list.scrollTop;
const sizeNow = () =>
  [list.scrollHeight, list.clientHeight, list.clientWidth].join();

export const focusList = () => focusStill(list);
export const isFarFromEnd = () => leftBelow() > FAR;

function rememberPlace() {
  lastTop = list.scrollTop;
  lastSize = sizeNow();
}

function drawEnd() {
  const isNeeded = !follows && (hasNewer || newCount > 0 || isFarFromEnd());
  if (!isNeeded && room.activeElement === end) focusStill(list);
  end.hidden = !isNeeded;
  end.classList.toggle("counts", newCount > 0);
  end.firstElementChild.textContent = newCount ? `${newCount} new` : "";
  end.setAttribute(
    "aria-label",
    newCount ? `${newCount} new, go to the end` : "Go to the end",
  );
  end.title = "Go to the end";
}

function follow() {
  follows = true;
  newCount = 0;
}

function stay() {
  if (follows) list.scrollTop = list.scrollHeight;
  rememberPlace();
  stage.style.setProperty("--bar", `${list.offsetWidth - list.clientWidth}px`);
  drawEnd();
}

export function goToEnd(behavior) {
  if (hasNewer) return load().catch(complain);
  const isSmooth = behavior === "smooth" && !reducedMotion.matches;
  follow();
  if (isSmooth && leftBelow() > list.clientHeight)
    list.scrollTop = list.scrollHeight - 2 * list.clientHeight;
  list.scrollTo({
    top: list.scrollHeight,
    behavior: isSmooth ? "smooth" : "instant",
  });
  rememberPlace();
  drawEnd();
}

function onScroll() {
  if (sizeNow() !== lastSize) return stay();
  const top = list.scrollTop;
  if (leftBelow() <= AT_END && !hasNewer) follow();
  else if (top < lastTop) follows = false;
  lastTop = top;
  if (top < NEAR_EDGE && hasOlder && !follows) loadOlder().catch(complain);
  if (leftBelow() < NEAR_EDGE && hasNewer) loadNewer().catch(complain);
  drawEnd();
}

export async function jump(id) {
  if (!isLoaded()) return;
  const openChannel = current;
  if (!cardOf(id)) await loadAround(id);
  if (current !== openChannel) return;
  const card = cardOf(id);
  if (!card) return jumpToOther(id);
  follows = false;
  stay();
  card.scrollIntoView({ block: "center" });
  onScroll();
  lightUp(card);
}

function lightUp(card) {
  clearTimeout(lightTimer);
  content.querySelector(".shown")?.classList.remove("shown");
  card.classList.add("shown");
  lightTimer = setTimeout(() => card.classList.remove("shown"), LIT);
}

async function jumpToOther(id) {
  const openChannel = current;
  const [message] = await askMessages({ after: id - 1, limit: 1 });
  if (current !== openChannel) return;
  if (message?.id !== id) return complain("This message is not there any more");
  if (isHere(message)) return;
  await choose(message.channel);
  await jump(id);
}

async function fetchPart(part) {
  const meanwhile = [];
  arrivals.add(meanwhile);
  try {
    const found = await askMessages({
      limit: PAGE_SIZE,
      ...part,
      ...(current !== null && { channel: current }),
    });
    meanwhile
      .filter((entry) => entry.verdict)
      .forEach((entry) => takeVerdict(entry, found));
    return { found, meanwhile, isFull: found.length === PAGE_SIZE };
  } finally {
    arrivals.delete(meanwhile);
  }
}

const isHere = (message) => current === null || message.channel === current;

function withArrivals({ found, meanwhile }) {
  const newest = found.at(-1)?.id ?? 0;
  return [
    ...found,
    ...meanwhile.filter(
      (message) => !message.verdict && message.id > newest && isHere(message),
    ),
  ];
}

export async function load() {
  const ownTurn = ++turn;
  const wanted = current;
  const part = await fetchPart({});
  if (ownTurn !== turn) return;
  messages = withArrivals(part);
  hasOlder = part.isFull;
  hasNewer = false;
  loaded = wanted;
  drawAll();
  goToEnd("instant");
}

async function loadAround(id) {
  const ownTurn = ++turn;
  const [before, after] = await Promise.all([
    fetchPart({ before: id + 1 }),
    fetchPart({ after: id }),
  ]);
  if (ownTurn !== turn || before.found.at(-1)?.id !== id) return;
  hasOlder = before.isFull;
  hasNewer = after.isFull;
  messages = [
    ...before.found,
    ...(hasNewer ? after.found : withArrivals(after)),
  ];
  drawAll();
}

function loadOlder() {
  olderLoad ??= takeOlder().finally(() => {
    olderLoad = null;
  });
  return olderLoad;
}

async function takeOlder() {
  if (!isLoaded()) return;
  const ownTurn = turn;
  const { found, isFull } = await fetchPart({ before: messages[0].id });
  if (ownTurn !== turn) return;
  hasOlder = isFull;
  const fromEnd = list.scrollHeight - list.scrollTop;
  prepend(found);
  list.scrollTop = list.scrollHeight - fromEnd;
  rememberPlace();
}

function loadNewer() {
  newerLoad ??= takeNewer().finally(() => {
    newerLoad = null;
  });
  return newerLoad;
}

async function takeNewer() {
  if (!isLoaded()) return;
  const ownTurn = turn;
  const part = await fetchPart({ after: messages.at(-1).id });
  if (ownTurn !== turn) return;
  hasNewer = part.isFull;
  append(hasNewer ? part.found : withArrivals(part));
  stay();
}

function takeVerdict({ from, reply_to: id, verdict }, among = messages) {
  const message = messageOf(id, among);
  if (!message) return;
  message.verdicts = { ...message.verdicts, [from]: verdict };
  if (verdict === "withdrawn") delete message.verdicts[from];
  const card = cardOf(id);
  if (card) redrawFacts(card, message);
}

function takeMessage(message) {
  if ((hasNewer || !follows) && !isOwn(message) && newCount++ === 0) {
    content.querySelector(".fresh-line")?.remove();
    firstNew = message.id;
  }
  if (hasNewer) return;
  content.querySelector(".empty")?.remove();
  append([message]);
  last.card.classList.add("arrives");
}

export function receive(entries) {
  for (const entry of entries) {
    arrivals.forEach((meanwhile) => meanwhile.push(entry));
    if (entry.verdict) takeVerdict(entry);
    else if (!isHere(entry)) countUnseen(entry);
    else if (!messageOf(entry.id)) takeMessage(entry);
  }
  stay();
}

export async function forgetMessages(channel) {
  const left = messages.filter((message) => message.channel !== channel);
  if (!left.length) return load();
  const edge = list.getBoundingClientRect().top;
  const kept = left.find(
    (message) => cardOf(message.id)?.getBoundingClientRect().bottom > edge,
  );
  const topOf = (message) => cardOf(message.id).getBoundingClientRect().top;
  const before = kept && topOf(kept);
  messages = left;
  if (firstNew !== null && !hasNewer) {
    const unread = messages.filter((message) => message.id >= firstNew);
    firstNew = unread[0]?.id ?? null;
    newCount = Math.min(newCount, unread.length);
  }
  drawAll();
  if (!follows && kept) list.scrollTop += topOf(kept) - before;
  stay();
}

list.onscroll = onScroll;
end.onclick = () => goToEnd("smooth");
onChoose((firstUnseen) => {
  firstNew = firstUnseen;
  return load();
});
room.addEventListener("contextmenu", (event) => {
  const { target } = event;
  const message = messageAt(target);
  const selected = selectedPart();
  openMenuBy(event, entriesFor({ message, selected, ...partAt(target) }));
});
const observer = new ResizeObserver(stay);
observer.observe(list);
observer.observe(content);
