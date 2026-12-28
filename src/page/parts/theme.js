import { $, icon, label } from "../tools/dom.js";
import { openMenuAt } from "../tools/menu.js";

const KEPT = "theme";
const SYSTEM = "system";
const TEXTS = { [SYSTEM]: "Like the system", light: "Light", dark: "Dark" };

function chosenTheme() {
  const kept = localStorage.getItem(KEPT);
  return kept in TEXTS ? kept : SYSTEM;
}

function drawTheme() {
  const theme = chosenTheme();
  document.documentElement.dataset.theme = theme;
  $("theme").replaceChildren(icon(theme));
  label($("theme"), `Theme: ${TEXTS[theme].toLowerCase()}`);
}

function takeTheme(theme) {
  localStorage.setItem(KEPT, theme);
  drawTheme();
}

$("theme").onclick = () => {
  const chosen = chosenTheme();
  const entries = Object.entries(TEXTS).map(([theme, text]) => ({
    picture: theme,
    text,
    action: () => takeTheme(theme),
    kind: theme === chosen ? "chosen" : "",
  }));
  openMenuAt($("theme"), entries);
};
addEventListener("storage", drawTheme);
drawTheme();
