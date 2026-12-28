import { current, isGone, onChoose, takeChannels } from "./channels.js";
import { drawDraft } from "./draft.js";
import {
  isLoaded,
  load,
  nameDays,
  receive,
  shownChannels,
} from "./messages.js";
import { drawPanel } from "./panel.js";
import { icon, make } from "../shared/dom.js";
import { complain, hideProblem } from "./notice.js";
import { takePeople } from "../shared/people.js";
import { askState } from "../shared/relay.js";
import { claim } from "../shared/room.js";
import { drawLoss, loseChannel } from "./deletion.js";
import { hasUnsent } from "./send.js";
import { countInTab } from "./tab.js";

const LOST_AFTER = 2500;
const SLEPT = 30 * 1000;
const RETRY = 3000;
const LATER = 5000;
const REFRESH = 60 * 1000;
const ADDRESS = new URL(import.meta.url).pathname;
const UNSENT = "Your message is not sent yet. Reload without it?";
const ignore = () => {};
const { link, reload } = claim("link");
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
  nameDays();
  drawDraft();
  drawLoss();
  reload.hidden = ADDRESS.startsWith(state.page);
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

function openSource() {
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
      () => askState().then(openSource, () => setTimeout(openSource, LATER)),
      RETRY,
    );
  };
  source.addEventListener("deleted", ({ data }) => {
    const { channel, by } = JSON.parse(data);
    loseChannel(channel, by).catch(ignore);
  });
  source.onmessage = ({ data }) => {
    const entries = JSON.parse(data);
    newest = Math.max(newest, entries.at(-1).id);
    receive(entries);
    countInTab(entries);
    refresh().catch(ignore);
  };
}

export function connect(after) {
  newest = after;
  isStarted = true;
  openSource();
}

export function disconnect() {
  isStarted = false;
  source?.close();
}

function connectAgain() {
  wasLost = true;
  openSource();
}

function wake() {
  if (document.hidden) {
    hiddenAt = Date.now();
    return;
  }
  const isStale =
    source?.readyState !== EventSource.OPEN || Date.now() - hiddenAt > SLEPT;
  if (isStarted && isStale) connectAgain();
}

reload.onclick = () => {
  if (!hasUnsent() || confirm(UNSENT)) location.reload();
};
document.addEventListener("visibilitychange", wake);
addEventListener("online", wake);
addEventListener("pagehide", () => source?.close());
addEventListener("pageshow", (event) => {
  if (event.persisted) connectAgain();
});
setInterval(() => {
  if (isStarted && !document.hidden) refresh().catch(ignore);
}, REFRESH);
onChoose(refresh);
