import { badge, icon, make, placeInWindow } from "../tools/dom.js";
import { openMenu, openMenuBy, placeBeside } from "../tools/menu.js";
import { complain, hideNotice } from "../tools/notice.js";
import { limits } from "../tools/relay.js";
import { claim, rememberFocus } from "../tools/room.js";

const listeners = [];
const unseen = new Map();
const unmade = new Set();
const {
  room,
  current: picker,
  line,
  channels,
  naming,
  newname,
  everything,
  create,
  more,
  misnamed,
} = claim("channels");
let made = [];
let entriesFor = () => [];
let welcome = () => {};
let giveFocusBack = () => {};

export let current = null;

export const channelNames = () => [...made.map(({ name }) => name), ...unmade];
const go = (name) => choose(name).catch(complain);

export const isUnmade = (name) => unmade.has(name);
export const isGone = (name) => !channelNames().includes(name);
export const messagesIn = (name) =>
  made.find((channel) => channel.name === name)?.messages ?? 0;

export function onChoose(action) {
  listeners.push(action);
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
  drawChannels();
  line
    .querySelector("[aria-current=true]")
    ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  await Promise.all(listeners.map((action) => action(firstUnseen)));
}

export function takeChannels(state) {
  made = state.channels;
  made.forEach(({ name }) => unmade.delete(name));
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

function drawButton(name, text) {
  const button = make(
    "button.channel",
    make("span", text),
    ...badge(unseen.get(name)?.count),
  );
  button.classList.toggle("unmade", unmade.has(name));
  button.setAttribute("aria-current", name === current);
  button.dataset.name = name ?? "";
  button.onclick = () => go(name);
  return button;
}

function drawCurrent() {
  const [name, count] = picker.querySelectorAll("span");
  const sum = [...unseen.values()].reduce(
    (total, entry) => total + entry.count,
    0,
  );
  picker.firstElementChild.replaceWith(
    icon(current === null ? "all" : "chosen"),
  );
  name.textContent = current ?? "All channels";
  count.textContent = `${sum} new`;
  count.hidden = !sum;
}

function drawChannels() {
  const focused = room.activeElement?.closest("button.channel")?.dataset.name;
  const stops = channelNames().map((name) =>
    make(
      unseen.has(name) ? "li.stop.fresh" : "li.stop",
      drawButton(name, name),
    ),
  );
  channels.replaceChildren(...stops);
  everything.replaceChildren(drawButton(null, "All channels"));
  if (focused !== undefined) {
    const buttons = [...line.querySelectorAll("button.channel")];
    buttons
      .find((button) => button.dataset.name === focused)
      ?.focus({ preventScroll: true });
  }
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
  newname.value = "";
  showMistake("");
  newname.focus();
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
  newname.setAttribute("aria-invalid", text !== "");
  placeInWindow(misnamed, field.left, room.host.getBoundingClientRect().left);
}

const typedName = () => newname.value.trim().replace(/^#+/, "");

function mistakeIn(name) {
  if (!name) return "Enter a name";
  if (name.length > limits.name)
    return `At most ${limits.name} characters, this has ${name.length}`;
  const wrong = name.match(/[^A-Za-z0-9._-]/u)?.[0];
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
newname.oninput = () => {
  if (misnamed.textContent) showMistake(mistakeIn(typedName()));
};
newname.onkeydown = (event) => {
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
