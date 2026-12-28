import { $, badge, focusStill, icon, make, placeWithin } from "./dom.js";

const GAP = 8;
const menu = $("options");
let opener = null;
let subject = null;
let anchor = null;

function drawEntry({ picture, text, action, kind = "", count = 0 }) {
  const button = make(
    "button",
    icon(picture),
    make("span", text),
    ...badge(count),
  );
  button.className = kind;
  button.setAttribute("role", "menuitem");
  button.onclick = () => {
    leaveMenu();
    action();
  };
  return button;
}

export function openMenu(entries, { left, top, bottom = top, about = null }) {
  closeMenu();
  opener = document.activeElement;
  subject = about;
  anchor = null;
  menu.replaceChildren(...entries.filter(Boolean).map(drawEntry));
  menu.showPopover();
  placeWithin(menu, left, innerWidth);
  const hasRoomBelow = bottom + menu.offsetHeight + GAP <= innerHeight;
  menu.style.top = `${Math.max(GAP, hasRoomBelow ? bottom : top - menu.offsetHeight)}px`;
  const first = menu.querySelector(".chosen") ?? menu.firstElementChild;
  focusStill(first);
  first.scrollIntoView({ block: "nearest" });
}

export function openMenuAt(button, entries, { gap = GAP, ...options } = {}) {
  const { left, top, bottom } = button.getBoundingClientRect();
  openMenu(entries, { left, top: top - gap, bottom: bottom + gap, ...options });
  anchor = button;
}

export function closeMenu() {
  if (menu.matches(":popover-open")) menu.hidePopover();
}

export function closeMenuAbout(name) {
  if (subject === name) closeMenu();
}

function leaveMenu() {
  closeMenu();
  if (opener?.isConnected) focusStill(opener);
}

menu.onkeydown = (event) => {
  const all = [...menu.children];
  const at = all.indexOf(document.activeElement);
  const next = {
    ArrowDown: at + 1,
    ArrowUp: at - 1,
    Home: 0,
    End: all.length - 1,
  }[event.key];
  if (event.key === "Escape" || event.key === "Tab") leaveMenu();
  else if (next === undefined) return;
  else all[(next + all.length) % all.length].focus();
  event.preventDefault();
  event.stopPropagation();
};

menu.oncontextmenu = (event) => {
  event.preventDefault();
  event.stopPropagation();
};

function closeUnless(isInside) {
  return (event) => {
    if (!isInside(event.target)) closeMenu();
  };
}

document.addEventListener(
  "pointerdown",
  closeUnless((target) => menu.contains(target)),
  true,
);
document.addEventListener(
  "scroll",
  closeUnless((target) => target === menu || anchor !== null),
  {
    capture: true,
    passive: true,
  },
);
addEventListener("blur", closeMenu);
addEventListener("resize", closeMenu);
