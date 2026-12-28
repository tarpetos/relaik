import { choose, isGone } from "./channels.js";
import "./context.js";
import { $ } from "./dom.js";
import { refresh, startListening, stopListening } from "./live.js";
import { complain } from "./notice.js";
import { closePanel } from "./panel.js";
import { face, me } from "./people.js";
import { ask, askMessages, onSignedOut } from "./relay.js";
import { openSearch } from "./search.js";
import "./send.js";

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
$("leave").onclick = () => ask("POST", "/api/logout", {}).then(showLogin, complain);

document.addEventListener("keydown", (event) => {
  const isShortcut = (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.code === "KeyK";
  if (!isShortcut || $("inside").hidden || document.querySelector("dialog[open]")) return;
  event.preventDefault();
  openSearch("here");
});
document.addEventListener(
  "keydown",
  (event) => {
    if (event.key === "Tab") document.documentElement.classList.add("by-keyboard");
  },
  true,
);
document.addEventListener("pointerdown", () => document.documentElement.classList.remove("by-keyboard"), true);

onSignedOut(showLogin);
begin().catch((problem) => {
  if (!$("login").hidden) return;
  showLogin();
  $("refused").textContent = problem.message;
});
