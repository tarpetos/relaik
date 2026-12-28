import { $, badge, make } from "../tools/dom.js";
import { openMenuAt } from "../tools/menu.js";
import { complain, hideNotice } from "../tools/notice.js";
import { openNaming } from "./naming.js";

const listeners = [];
const unseen = new Map();
const unmade = new Set();
let made = [];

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
  $("line")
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

export async function createChannel(name) {
  if (isGone(name)) unmade.add(name);
  await choose(name);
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
  const [name, count] = $("current").querySelectorAll("span");
  const sum = [...unseen.values()].reduce(
    (total, entry) => total + entry.count,
    0,
  );
  $("current")
    .querySelector("use")
    .setAttribute("href", current === null ? "#i-all" : "#i-chosen");
  name.textContent = current ?? "All channels";
  count.textContent = `${sum} new`;
  count.hidden = !sum;
}

function drawChannels() {
  const focused = document.activeElement.closest("#line button.channel")
    ?.dataset.name;
  const stops = channelNames().map((name) =>
    make(
      unseen.has(name) ? "li.stop.fresh" : "li.stop",
      drawButton(name, name),
    ),
  );
  $("channels").replaceChildren(...stops);
  $("everything").replaceChildren(drawButton(null, "All channels"));
  if (focused !== undefined) {
    const buttons = [...$("line").querySelectorAll("button.channel")];
    buttons
      .find((button) => button.dataset.name === focused)
      ?.focus({ preventScroll: true });
  }
  $("more").hidden = current === null || unmade.has(current);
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

$("current").onclick = () => {
  const everything = {
    picture: "all",
    text: "All channels",
    action: () => go(null),
  };
  const entries = [
    ...stopsFor(channelNames(), current, go),
    { ...everything, kind: current === null ? "chosen" : "" },
    { picture: "plus", text: "New channel", action: openNaming },
  ];
  openMenuAt($("current"), entries);
};

$("line").onwheel = (event) => {
  $("line").scrollLeft += event.deltaY;
};
