import "./actions/context.js";
import { refresh, startListening, stopListening } from "./actions/live.js";
import { openSearch } from "./actions/search.js";
import "./actions/send.js";
import { choose, isGone } from "./parts/channels.js";
import { closePanel } from "./parts/panel.js";
import "./parts/theme.js";
import { $ } from "./tools/dom.js";
import { complain } from "./tools/notice.js";
import { face, me } from "./tools/people.js";
import { ask, askMessages, onSignedOut } from "./tools/relay.js";

function showLogin() {
  stopListening();
  closePanel();
  $("inside").hidden = true;
  $("login").hidden = false;
  $("token").focus();
}

async function begin() {
  const last = location.hash.slice(1);
  await refresh();
  $("me").textContent = me;
  $("me").parentElement.querySelector(".face")?.remove();
  $("me").before(face(me));
  $("login").hidden = true;
  $("inside").hidden = false;
  const [newest] = await askMessages({ limit: 1 });
  await choose(isGone(last) ? null : last);
  startListening(newest?.id ?? 0);
}

$("login").onsubmit = async (event) => {
  event.preventDefault();
  $("refused").textContent = "";
  try {
    await ask("POST", "/api/login", { token: $("token").value });
    $("token").value = "";
    await begin();
  } catch (problem) {
    $("refused").textContent = problem.message;
  }
};
$("leave").onclick = () =>
  ask("POST", "/api/logout", {}).then(showLogin, complain);

document.addEventListener("keydown", (event) => {
  const isShortcut =
    (event.ctrlKey || event.metaKey) &&
    !event.shiftKey &&
    !event.altKey &&
    event.code === "KeyK";
  if (
    !isShortcut ||
    $("inside").hidden ||
    document.querySelector("dialog[open]")
  )
    return;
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

onSignedOut(showLogin);
begin().catch((problem) => {
  if (!$("login").hidden) return;
  showLogin();
  $("refused").textContent = problem.message;
});
