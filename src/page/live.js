import { current, drawChannels, isGone, onChoose, takeChannels } from "./channels.js";
import { $, icon, make } from "./dom.js";
import { traceDraft } from "./draft.js";
import { complain, hideProblem } from "./notice.js";
import { drawPanel } from "./panel.js";
import { takePeople } from "./people.js";
import { askState } from "./relay.js";
import { drawLoss, loseChannel } from "./removal.js";
import { isLoaded, load, receive, shownChannels } from "./thread.js";

const LOST_AFTER = 2500;
const SLEPT = 30 * 1000;
const RETRY = 3000;
const LATER = 5000;
const REFRESH = 60 * 1000;
const ignore = () => {};
let source = null;
let newest = 0;
let wasLost = false;
let lostTimer = 0;
let hiddenAt = 0;

const isInside = () => !$("inside").hidden;

export function takeState(state) {
  takeChannels(state);
  takePeople(state);
}

async function refresh() {
  takeState(await askState());
  drawChannels();
  drawPanel();
  traceDraft();
  drawLoss();
}

async function catchUp() {
  await refresh();
  if (!isLoaded()) {
    await load();
    hideProblem();
  }
  const shown = shownChannels();
  if (current !== null) shown.add(current);
  for (const name of shown) if (isGone(name)) await loseChannel(name);
}

function showLost() {
  $("link").replaceChildren(icon("lost"), make("span", "Connecting again"));
}

function listen() {
  source?.close();
  if (!isInside()) return;
  source = new EventSource(`/api/events?after=${newest}`);
  source.onopen = () => {
    clearTimeout(lostTimer);
    lostTimer = 0;
    $("link").replaceChildren();
    if (wasLost) catchUp().catch(complain);
    wasLost = false;
  };
  source.onerror = () => {
    wasLost = true;
    lostTimer ||= setTimeout(showLost, LOST_AFTER);
    if (source.readyState !== EventSource.CLOSED) return;
    setTimeout(() => askState().then(listen, () => setTimeout(listen, LATER)), RETRY);
  };
  source.addEventListener("removed", ({ data }) => {
    const { channel, by } = JSON.parse(data);
    loseChannel(channel, by).catch(ignore);
  });
  source.onmessage = ({ data }) => {
    const entries = JSON.parse(data);
    newest = Math.max(newest, entries.at(-1).id);
    receive(entries);
    refresh().catch(ignore);
  };
}

export function startListening(after) {
  newest = after;
  listen();
}

export function stopListening() {
  source?.close();
}

function listenAgain() {
  wasLost = true;
  listen();
}

function wake() {
  if (document.hidden) {
    hiddenAt = Date.now();
    return;
  }
  const isStale = source?.readyState !== EventSource.OPEN || Date.now() - hiddenAt > SLEPT;
  if (source && isInside() && isStale) listenAgain();
}

document.addEventListener("visibilitychange", wake);
addEventListener("online", wake);
addEventListener("pagehide", stopListening);
addEventListener("pageshow", (event) => {
  if (event.persisted) listenAgain();
});
setInterval(() => {
  if (isInside() && !document.hidden) refresh().catch(ignore);
}, REFRESH);
onChoose(refresh);
