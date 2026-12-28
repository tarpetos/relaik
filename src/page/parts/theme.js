import { icon, label } from "../tools/dom.js";
import { placeBeside, openMenu } from "../tools/menu.js";
import { claim } from "../tools/room.js";

const KEPT = "theme";
const SYSTEM = "system";
const TEXTS = { [SYSTEM]: "Like the system", light: "Light", dark: "Dark" };
const { theme: button } = claim("theme");

function chosenTheme() {
  const kept = localStorage.getItem(KEPT);
  return kept in TEXTS ? kept : SYSTEM;
}

function drawTheme() {
  const theme = chosenTheme();
  document.documentElement.dataset.theme = theme;
  button.replaceChildren(icon(theme));
  label(button, `Theme: ${TEXTS[theme].toLowerCase()}`);
}

function takeTheme(theme) {
  localStorage.setItem(KEPT, theme);
  drawTheme();
}

button.onclick = () => {
  const chosen = chosenTheme();
  const entries = Object.entries(TEXTS).map(([theme, text]) => ({
    picture: theme,
    text,
    action: () => takeTheme(theme),
    kind: theme === chosen ? "chosen" : "",
  }));
  openMenu(entries, placeBeside(button));
};
addEventListener("storage", drawTheme);
drawTheme();
