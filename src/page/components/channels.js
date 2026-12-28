import { iconAddress, make, placeInWindow } from "../shared/dom.js";
import { openMenu, openMenuBy, placeBeside } from "./menu.js";
import { complain, hideNotice, hideProblem } from "./notice.js";
import { limits } from "../shared/relay.js";
import { claim, rememberFocus } from "../shared/room.js";

const chooseActions = [];
const unseen = new Map();
const unmade = new Set();
const stops = new Map();
const {
  room,
  current: picker,
  line,
  channels,
  naming,
  newName,
  everything,
  create,
  more,
  misnamed,
} = claim("channels");
let made = [];
const allChannels = makeButton(null);
let entriesFor = () => [];
let welcome = () => {};
let giveFocusBack = () => {};

export let current = null;

export const channelNames = () => [...made.map(({ name }) => name), ...unmade];
const go = (name) => choose(name).catch(complain);

export const isUnmade = (name) => unmade.has(name);
export const isGone = (name) => !channelNames().includes(name);
export const messageCount = (name) =>
  made.find((channel) => channel.name === name)?.messages ?? 0;

export function onChoose(action) {
  chooseActions.push(action);
}

export function onCreate(action) {
  welcome = action;
}

export function fillChannelMenu(entries) {
  entriesFor = entries;
}

export async function choose(name) {
  const firstUnseen = unseen.get(name)?.first ?? null;
  current = name;
  history.replaceState(
    null,
    "",
    name === null ? location.pathname : `#${name}`,
  );
  if (name === null) unseen.clear();
  else unseen.delete(name);
  hideNotice();
  hideProblem();
  drawChannels();
  line
    .querySelector("[aria-current=true]")
    ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  await Promise.all(chooseActions.map((action) => action(firstUnseen)));
}

export function takeChannels(state) {
  const before = made;
  made = state.channels;
  made.forEach(({ name }) => unmade.delete(name));
  before
    .filter(({ name }) => isGone(name))
    .forEach(({ name }) => unseen.delete(name));
  drawChannels();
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

async function createChannel(name) {
  if (isGone(name)) unmade.add(name);
  await choose(name);
  welcome();
}

function makeButton(name) {
  const button = make(
    "button.channel",
    make("span", name ?? "All channels"),
    make("span.new"),
  );
  button.dataset.name = name ?? "";
  button.onclick = () => go(name);
  return button;
}

function stopOf(name) {
  if (!stops.has(name)) stops.set(name, make("li.stop", makeButton(name)));
  return stops.get(name);
}

function drawStop(name) {
  const stop = stopOf(name);
  const button = stop.firstElementChild;
  const count = unseen.get(name)?.count;
  stop.classList.toggle("fresh", unseen.has(name));
  button.classList.toggle("unmade", unmade.has(name));
  button.setAttribute("aria-current", name === current);
  button.lastElementChild.textContent = count ? `${count} new` : "";
  return stop;
}

function drawCurrent() {
  const [name, count] = picker.querySelectorAll("span");
  const sum = [...unseen.values()].reduce(
    (total, entry) => total + entry.count,
    0,
  );
  picker
    .querySelector("use")
    .setAttribute("href", iconAddress(current === null ? "all" : "chosen"));
  name.textContent = current ?? "All channels";
  count.textContent = `${sum} new`;
  count.hidden = !sum;
}

function drawChannels() {
  const names = channelNames();
  for (const [name, stop] of stops) {
    if (names.includes(name)) continue;
    stop.remove();
    stops.delete(name);
  }
  names.map(drawStop).forEach((stop, index) => {
    const place = channels.children[index];
    if (stop !== place) channels.insertBefore(stop, place ?? null);
  });
  allChannels.setAttribute("aria-current", current === null);
  more.hidden = current === null || unmade.has(current);
  drawCurrent();
}

export function stopsFor(names, chosen, action) {
  return names.map((name) => ({
    picture: name === chosen ? "chosen" : "stop",
    text: name,
    action: () => action(name),
    kind: name === chosen ? "stop chosen" : "stop",
    count: unseen.get(name)?.count,
  }));
}

export function openNaming() {
  giveFocusBack = rememberFocus();
  naming.hidden = false;
  create.setAttribute("aria-expanded", true);
  newName.value = "";
  showMistake("");
  newName.focus();
  naming.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function closeNaming() {
  if (naming.hidden) return;
  naming.hidden = true;
  create.setAttribute("aria-expanded", false);
  showMistake("");
}

function showMistake(text) {
  const field = naming.querySelector("label").getBoundingClientRect();
  misnamed.textContent = text;
  newName.setAttribute("aria-invalid", text !== "");
  placeInWindow(misnamed, field.left, room.host.getBoundingClientRect().left);
}

const typedName = () => newName.value.trim().replace(/^#+/, "");

function mistakeIn(name) {
  if (!name) return "Enter a name";
  if (name.length > limits.name)
    return `At most ${limits.name} characters, this has ${name.length}`;
  const wrong = name.match(/[^A-Za-z0-9._-]/u)?.[0];
  if (/^\.+$/.test(name)) return "A name needs more than dots";
  if (!wrong) return "";
  return `${wrong.trim() ? `"${wrong}"` : "A space"} is not allowed. Use letters a to z, digits, - _ and .`;
}

picker.onclick = () => {
  const all = {
    picture: "all",
    text: "All channels",
    action: () => go(null),
  };
  const entries = [
    ...stopsFor(channelNames(), current, go),
    { ...all, kind: current === null ? "chosen" : "" },
    { picture: "plus", text: "New channel", action: openNaming },
  ];
  openMenu(entries, placeBeside(picker));
};

everything.append(allChannels);
line.onwheel = (event) => {
  line.scrollLeft += event.deltaY;
};
more.onclick = () =>
  openMenu(entriesFor(current), { ...placeBeside(more, 4), about: current });
room.addEventListener("contextmenu", (event) => {
  const name = event.target.closest(".stop .channel")?.dataset.name;
  if (name) openMenuBy(event, entriesFor(name));
});

create.onclick = () => (naming.hidden ? openNaming() : closeNaming());
naming.onsubmit = (event) => {
  event.preventDefault();
  const name = typedName();
  const mistake = mistakeIn(name);
  showMistake(mistake);
  if (mistake) return;
  closeNaming();
  createChannel(name).catch(complain);
};
newName.oninput = () => {
  if (misnamed.textContent) showMistake(mistakeIn(typedName()));
};
newName.onkeydown = (event) => {
  if (event.key !== "Escape") return;
  closeNaming();
  giveFocusBack();
};
room.addEventListener("pointerdown", ({ target }) => {
  if (!naming.contains(target) && !create.contains(target)) closeNaming();
});
document.addEventListener(
  "pointerdown",
  ({ target }) => {
    if (target !== room.host) closeNaming();
  },
  true,
);
