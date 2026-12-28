import { $, badge, make, placeWithin } from "./dom.js";
import { openMenuAt } from "./menu.js";
import { complain, hideNotice } from "./notice.js";
import { limits } from "./relay.js";

const FIRST = "general";
const listeners = [];
const unseen = new Map();
const unmade = new Set();
let made = [];
let target = null;

export let current = null;

const names = () => [...made.map(({ name }) => name), ...unmade];
const go = (name) => choose(name).catch(complain);

export const isUnmade = (name) => unmade.has(name);
export const isGone = (name) => !names().includes(name);
export const messagesIn = (name) => made.find((channel) => channel.name === name)?.messages ?? 0;

export function onChoose(action) {
  listeners.push(action);
}

export async function choose(name) {
  const firstUnseen = unseen.get(name)?.first ?? null;
  current = name;
  history.replaceState(null, "", name === null ? location.pathname : `#${name}`);
  if (name === null) unseen.clear();
  else unseen.delete(name);
  hideNotice();
  drawChannels();
  $("line").querySelector("[aria-current=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  await Promise.all(listeners.map((action) => action(firstUnseen)));
}

export function takeChannels(state) {
  made = state.channels;
  made.forEach(({ name }) => unmade.delete(name));
}

export function countUnseen({ id, channel }) {
  const { count, first } = unseen.get(channel) ?? { count: 0, first: id };
  unseen.set(channel, { count: count + 1, first });
}

export function dropChannel(name) {
  made = made.filter((channel) => channel.name !== name);
  unseen.delete(name);
  unmade.delete(name);
  drawChannels();
}

export function targetChannel() {
  return [target, FIRST].find((name) => names().includes(name)) ?? names()[0] ?? FIRST;
}

function drawButton(name, text) {
  const button = make("button.channel", make("span", text), ...badge(unseen.get(name)?.count));
  button.classList.toggle("unmade", unmade.has(name));
  button.setAttribute("aria-current", name === current);
  button.dataset.name = name ?? "";
  button.onclick = () => go(name);
  return button;
}

function drawCurrent() {
  const [name, count] = $("current").querySelectorAll("span");
  const sum = [...unseen.values()].reduce((total, entry) => total + entry.count, 0);
  $("current")
    .querySelector("use")
    .setAttribute("href", current === null ? "#i-all" : "#i-chosen");
  name.textContent = current ?? "All channels";
  count.textContent = `${sum} new`;
  count.hidden = !sum;
}

export function drawChannels() {
  const focused = document.activeElement.closest("#line button.channel")?.dataset.name;
  const stops = names().map((name) => make(unseen.has(name) ? "li.stop.fresh" : "li.stop", drawButton(name, name)));
  $("channels").replaceChildren(...stops);
  $("everything").replaceChildren(drawButton(null, "All channels"));
  if (focused !== undefined) {
    const buttons = [...$("line").querySelectorAll("button.channel")];
    buttons.find((button) => button.dataset.name === focused)?.focus({ preventScroll: true });
  }
  $("more").hidden = current === null || unmade.has(current);
  $("where").querySelector("span").textContent = targetChannel();
  drawCurrent();
}

function stopsFor(offered, chosen, action) {
  return offered.map((name) => ({
    picture: name === chosen ? "chosen" : "stop",
    text: name,
    action: () => action(name),
    kind: name === chosen ? "stop chosen" : "stop",
    count: unseen.get(name)?.count,
  }));
}

function takeTarget(name) {
  target = name;
  drawChannels();
  $("draft").focus();
}

$("where").onclick = () => {
  const offered = names().length ? names() : [FIRST];
  openMenuAt($("where"), stopsFor(offered, targetChannel(), takeTarget), { stays: true });
};

$("current").onclick = () => {
  const everything = { picture: "all", text: "All channels", action: () => go(null) };
  const entries = [
    ...stopsFor(names(), current, go),
    { ...everything, kind: current === null ? "chosen" : "" },
    { picture: "plus", text: "New channel", action: openNaming },
  ];
  openMenuAt($("current"), entries, { stays: true });
};

$("line").onwheel = (event) => {
  $("line").scrollLeft += event.deltaY;
};

export function openNaming() {
  $("naming").hidden = false;
  $("create").setAttribute("aria-expanded", true);
  $("newname").value = "";
  showMistake("");
  $("newname").focus();
  $("naming").scrollIntoView({ block: "nearest", inline: "nearest" });
}

function closeNaming() {
  $("naming").hidden = true;
  $("create").setAttribute("aria-expanded", false);
  showMistake("");
}

function showMistake(text) {
  const header = $("misnamed").parentElement.getBoundingClientRect();
  const field = $("naming").querySelector("label").getBoundingClientRect();
  $("misnamed").textContent = text;
  $("newname").setAttribute("aria-invalid", text !== "");
  placeWithin($("misnamed"), field.left - header.left, header.width);
}

const typedName = () => $("newname").value.trim().replace(/^#+/, "");

function mistakeIn(name) {
  if (!name) return "Enter a name";
  if (name.length > limits.name) return `At most ${limits.name} characters, this has ${name.length}`;
  const wrong = name.match(/[^A-Za-z0-9._-]/u)?.[0];
  if (!wrong) return "";
  return `${wrong.trim() ? `"${wrong}"` : "A space"} is not allowed. Use letters a to z, digits, - _ and .`;
}

async function create() {
  const name = typedName();
  const mistake = mistakeIn(name);
  showMistake(mistake);
  if (mistake) return;
  if (isGone(name)) unmade.add(name);
  closeNaming();
  await choose(name);
  $("draft").focus();
}

$("create").onclick = () => ($("naming").hidden ? openNaming() : closeNaming());
$("naming").onsubmit = (event) => {
  event.preventDefault();
  create().catch(complain);
};
$("newname").oninput = () => {
  if ($("misnamed").textContent) showMistake(mistakeIn(typedName()));
};
$("newname").onkeydown = (event) => {
  if (event.key !== "Escape") return;
  closeNaming();
  ($("create").checkVisibility() ? $("create") : $("current")).focus();
};
document.addEventListener(
  "pointerdown",
  ({ target }) => {
    const isOutside = !$("naming").contains(target) && !$("create").contains(target);
    if (isOutside && !$("naming").hidden) closeNaming();
  },
  true,
);
