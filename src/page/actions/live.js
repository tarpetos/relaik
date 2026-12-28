import { current, isGone, onChoose, takeChannels } from "../parts/channels.js";
import { drawDraft } from "../parts/draft.js";
import { isLoaded, load, receive, shownChannels } from "../parts/list.js";
import { drawPanel } from "../parts/panel.js";
import { icon, make } from "../tools/dom.js";
import { complain, hideProblem } from "../tools/notice.js";
import { takePeople } from "../tools/people.js";
import { askState } from "../tools/relay.js";
import { claim } from "../tools/room.js";
import { drawLoss, loseChannel } from "./removal.js";

const LOST_AFTER = 2500;
const SLEPT = 30 * 1000;
const RETRY = 3000;
const LATER = 5000;
const REFRESH = 60 * 1000;
const ignore = () => {};
const { link } = claim("link");
let source = null;
let isStarted = false;
let newest = 0;
let wasLost = false;
let lostTimer = 0;
let hiddenAt = 0;

export async function refresh() {
  const state = await askState();
  takeChannels(state);
  takePeople(state);
  drawPanel();
  drawDraft();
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
  link.replaceChildren(icon("lost"), make("span", "Connecting again"));
}

function listen() {
  source?.close();
  if (!isStarted) return;
  source = new EventSource(`/api/events?after=${newest}`);
  source.onopen = () => {
    clearTimeout(lostTimer);
    lostTimer = 0;
    link.replaceChildren();
    if (wasLost) catchUp().catch(complain);
    wasLost = false;
  };
  source.onerror = () => {
    wasLost = true;
    lostTimer ||= setTimeout(showLost, LOST_AFTER);
    if (source.readyState !== EventSource.CLOSED) return;
    setTimeout(
      () => askState().then(listen, () => setTimeout(listen, LATER)),
      RETRY,
    );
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
  isStarted = true;
  listen();
}

export function stopListening() {
  isStarted = false;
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
  const isStale =
    source?.readyState !== EventSource.OPEN || Date.now() - hiddenAt > SLEPT;
  if (isStarted && isStale) listenAgain();
}

document.addEventListener("visibilitychange", wake);
addEventListener("online", wake);
addEventListener("pagehide", () => source?.close());
addEventListener("pageshow", (event) => {
  if (event.persisted) listenAgain();
});
setInterval(() => {
  if (isStarted && !document.hidden) refresh().catch(ignore);
}, REFRESH);
onChoose(refresh);
