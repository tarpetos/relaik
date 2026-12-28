import { choose, onChoose } from "./channels.js";
import { focusList } from "./list.js";
import { jump } from "./messages.js";
import { closePanel } from "./panel.js";
import { conversation } from "../shared/conversation.js";
import { make, refill } from "../shared/dom.js";
import { complain } from "./notice.js";
import { colored, face, nameTag } from "../shared/people.js";
import { askMessages } from "../shared/relay.js";
import { claim } from "../shared/room.js";
import { plainOf } from "../shared/text.js";

const MOST_RESULTS = 100;
const SHOWN_BEFORE = 60;
const SHOWN_TEXT = 400;
const PAUSE = 150;
const {
  room,
  search: area,
  wanted,
  here,
  anywhere,
  endSearch,
  tally,
  results,
} = claim("search");
const { find: opener } = claim("search-button");
let isEverywhere = false;
let turn = 0;
let timer = 0;

export function openSearch(scope) {
  isEverywhere = scope === "everywhere" || conversation.channel === null;
  closePanel();
  area.hidden = false;
  opener.setAttribute("aria-expanded", true);
  wanted.focus();
  wanted.select();
  search();
}

export function closeSearch() {
  area.hidden = true;
  opener.setAttribute("aria-expanded", false);
}

function leaveSearch() {
  closeSearch();
  opener.focus();
}

function tallyOf(text, count, where) {
  if (!text) return `Searches in ${where}`;
  if (!count) return `Nothing found in ${where}`;
  if (count === MOST_RESULTS)
    return `The newest ${MOST_RESULTS} in ${where}. Add a word to find older ones`;
  return `${count} found in ${where}`;
}

async function find() {
  const ownTurn = ++turn;
  const text = wanted.value.trim();
  const channel = isEverywhere ? null : conversation.channel;
  const part = {
    limit: MOST_RESULTS,
    search: text,
    ...(channel !== null && { channel }),
  };
  const found = text ? await askMessages(part) : [];
  if (ownTurn !== turn) return;
  tally.textContent = tallyOf(
    text,
    found.length,
    channel === null ? "all channels" : `#${channel}`,
  );
  refill(
    results,
    ...found.reverse().map((message) => make("li", drawResult(message, text))),
  );
}

async function search() {
  clearTimeout(timer);
  here.hidden = conversation.channel === null;
  here.textContent = `#${conversation.channel}`;
  here.setAttribute("aria-pressed", !isEverywhere);
  anywhere.setAttribute("aria-pressed", isEverywhere);
  try {
    await find();
  } catch (problem) {
    results.replaceChildren();
    tally.textContent = `Search failed: ${problem.message}`;
  }
}

function patternOf(text) {
  const words = text
    .split(/\s+/)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(
    `(${words.sort((one, other) => other.length - one.length).join("|")})`,
    "giu",
  );
}

function drawExcerpt({ text, images = [], files = [] }, pattern) {
  const names = [...images, ...files].map((file) => `[${file.name}]`);
  const all = [plainOf(text), ...names].join(" ").trim();
  const first = Math.max(0, all.search(pattern));
  const start =
    first > SHOWN_BEFORE ? all.lastIndexOf(" ", first - SHOWN_BEFORE) + 1 : 0;
  const parts = all.slice(start, start + SHOWN_TEXT).split(pattern);
  return make(
    "p",
    start ? "… " : "",
    ...parts.map((part, index) => (index % 2 ? make("mark", part) : part)),
  );
}

function drawResult(message, text) {
  const { from, at, channel } = message;
  const time = new Date(at).toLocaleString([], {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const head = make(
    "div",
    nameTag(from),
    make("small", `#${channel}`),
    make("small", time),
  );
  const button = make(
    "button.result",
    face(from),
    head,
    drawExcerpt(message, patternOf(text)),
  );
  button.onclick = () => visit(message).catch(complain);
  return colored(button, from);
}

async function visit(message) {
  closeSearch();
  if (!conversation.covers(message)) await choose(message.channel);
  focusList();
  await jump(message.id);
}

function step(event) {
  const change = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (event.key === "Escape") leaveSearch();
  else if (!change || event.isComposing) return;
  else {
    const all = [wanted, ...results.querySelectorAll("button")];
    const next = all.indexOf(room.activeElement) + change;
    all[Math.max(0, Math.min(all.length - 1, next))].focus();
  }
  event.preventDefault();
}

opener.onclick = () => (area.hidden ? openSearch("here") : closeSearch());
endSearch.onclick = leaveSearch;
here.onclick = anywhere.onclick = (event) => {
  isEverywhere = event.target === anywhere;
  wanted.focus();
  search();
};
wanted.oninput = () => {
  clearTimeout(timer);
  timer = setTimeout(search, PAUSE);
};
area.querySelector("form").onsubmit = async (event) => {
  event.preventDefault();
  await search();
  results.querySelector("button")?.focus();
};
area.onkeydown = step;
onChoose(closeSearch);
