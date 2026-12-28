import { $, placeWithin } from "../tools/dom.js";
import { complain } from "../tools/notice.js";
import { limits } from "../tools/relay.js";

let opener = null;
let take = () => {};

export function onNamed(action) {
  take = action;
}

export function openNaming() {
  opener = document.activeElement;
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
  if (name.length > limits.name)
    return `At most ${limits.name} characters, this has ${name.length}`;
  const wrong = name.match(/[^A-Za-z0-9._-]/u)?.[0];
  if (!wrong) return "";
  return `${wrong.trim() ? `"${wrong}"` : "A space"} is not allowed. Use letters a to z, digits, - _ and .`;
}

$("create").onclick = () => ($("naming").hidden ? openNaming() : closeNaming());
$("naming").onsubmit = (event) => {
  event.preventDefault();
  const name = typedName();
  const mistake = mistakeIn(name);
  showMistake(mistake);
  if (mistake) return;
  closeNaming();
  take(name).catch(complain);
};
$("newname").oninput = () => {
  if ($("misnamed").textContent) showMistake(mistakeIn(typedName()));
};
$("newname").onkeydown = (event) => {
  if (event.key !== "Escape") return;
  closeNaming();
  opener.focus();
};
document.addEventListener(
  "pointerdown",
  ({ target }) => {
    const isOutside =
      !$("naming").contains(target) && !$("create").contains(target);
    if (isOutside && !$("naming").hidden) closeNaming();
  },
  true,
);
