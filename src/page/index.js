import { entriesForNothing } from "./components/context.js";
import { refresh, connect, disconnect } from "./components/live.js";
import { isDeletionOpen } from "./components/deletion.js";
import { openSearch } from "./components/search.js";
import { addFiles } from "./components/send.js";
import { choose, isGone } from "./components/channels.js";
import {
  hideLogin,
  isLoginShown,
  onEnter,
  showLogin,
} from "./components/login.js";
import { closePanel, onLeave } from "./components/panel.js";
import "./components/theme.js";
import { isViewing } from "./components/viewer.js";
import { openMenuBy } from "./components/menu.js";
import { complain } from "./components/notice.js";
import { ask, askMessages, onSignedOut } from "./shared/relay.js";

const inside = document.getElementById("inside");
const main = document.getElementById("main");
const write = document.getElementById("write");
const drop = document.getElementById("drop");

function leave() {
  disconnect();
  closePanel();
  inside.hidden = true;
  showLogin();
}

async function begin() {
  const last = location.hash.slice(1);
  await refresh();
  hideLogin();
  inside.hidden = false;
  const [newest] = await askMessages({ limit: 1 });
  await choose(isGone(last) ? null : last);
  connect(newest?.id ?? 0);
}

inside.addEventListener("contextmenu", (event) =>
  openMenuBy(event, entriesForNothing()),
);

inside.ondragenter = inside.ondragover = (event) => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  drop.hidden = false;
};
inside.ondragleave = (event) => {
  if (!inside.contains(event.relatedTarget)) drop.hidden = true;
};
inside.ondrop = (event) => {
  drop.hidden = true;
  if (!event.dataTransfer.files.length) return;
  event.preventDefault();
  addFiles([...event.dataTransfer.files]);
};

new ResizeObserver(() =>
  main.style.setProperty("--write-height", `${write.offsetHeight}px`),
).observe(write);

document.addEventListener("keydown", (event) => {
  const isShortcut =
    (event.ctrlKey || event.metaKey) &&
    !event.shiftKey &&
    !event.altKey &&
    event.code === "KeyK";
  if (!isShortcut || inside.hidden || isViewing() || isDeletionOpen()) return;
  event.preventDefault();
  openSearch("here");
});
document.addEventListener(
  "keydown",
  (event) => {
    if (event.key === "Tab")
      document.documentElement.classList.add("by-keyboard");
  },
  true,
);
document.addEventListener(
  "pointerdown",
  () => document.documentElement.classList.remove("by-keyboard"),
  true,
);

onLeave(() => ask("POST", "/api/logout", {}).then(leave, complain));
onEnter(begin);
onSignedOut(leave);
begin().catch((problem) => {
  if (isLoginShown()) return;
  leave();
  showLogin(problem.message);
});
