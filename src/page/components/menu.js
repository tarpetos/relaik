import { focusStill, icon, make, placeInWindow } from "../shared/dom.js";
import { claim, rememberFocus } from "../shared/room.js";

const GAP = 8;
const { room, options: menu } = claim("menu");
let giveFocusBack = () => {};
let anchor = {};
let closedOpener = null;

function drawEntry({ picture, text, action, kind = "", count = 0 }) {
  const button = make(
    "button",
    icon(picture),
    make("span", text),
    ...(count ? [make("span.new", `${count} new`)] : []),
  );
  button.className = kind;
  button.setAttribute("role", "menuitem");
  button.onclick = () => {
    leaveMenu();
    action();
  };
  return button;
}

function edgesOf({ button, gap = GAP, left, top }) {
  if (!button) return { left, top, bottom: top };
  const box = button.getBoundingClientRect();
  return { left: box.left, top: box.top - gap, bottom: box.bottom + gap };
}

function placeMenu() {
  const { left, top, bottom } = edgesOf(anchor);
  placeInWindow(menu, left);
  const lowest = innerHeight - menu.offsetHeight - GAP;
  const wanted = bottom <= lowest ? bottom : top - menu.offsetHeight;
  menu.style.top = `${Math.max(GAP, Math.min(wanted, lowest))}px`;
}

export function openMenu(entries, nextAnchor) {
  if (nextAnchor.button && nextAnchor.button === closedOpener) return;
  closeMenu();
  anchor = nextAnchor;
  giveFocusBack = rememberFocus();
  menu.replaceChildren(...entries.filter(Boolean).map(drawEntry));
  menu.showPopover();
  placeMenu();
  const first = menu.querySelector(".chosen") ?? menu.firstElementChild;
  focusStill(first);
  first.scrollIntoView({ block: "nearest" });
}

export function openMenuBy(event, entries) {
  const { target, clientX, clientY, shiftKey } = event;
  if (shiftKey || event.defaultPrevented) return;
  event.preventDefault();
  const { left, top } = target.getBoundingClientRect();
  const isByKeyboard = !clientX && !clientY;
  openMenu(
    entries,
    isByKeyboard
      ? { left: left + 8, top: top + 8 }
      : { left: clientX, top: clientY },
  );
}

const isOpen = () => menu.matches(":popover-open");

export function closeMenu() {
  if (isOpen()) menu.hidePopover();
}

export function closeMenuAbout(name) {
  if (anchor.about === name) closeMenu();
}

function leaveMenu() {
  closeMenu();
  giveFocusBack();
}

menu.onkeydown = (event) => {
  const all = [...menu.children];
  const index = all.indexOf(room.activeElement);
  const next = {
    ArrowDown: index + 1,
    ArrowUp: index - 1,
    Home: 0,
    End: all.length - 1,
  }[event.key];
  if (event.key === "Escape" || event.key === "Tab") leaveMenu();
  else if (next === undefined) return;
  else all[(next + all.length) % all.length].focus();
  event.preventDefault();
  event.stopPropagation();
};

menu.oncontextmenu = (event) => event.preventDefault();

function closeFromOutside({ target }) {
  if (target !== room.host) closeMenu();
}

document.addEventListener(
  "pointerdown",
  (event) => {
    const isLeft = event.button === 0;
    closedOpener = isLeft && isOpen() ? anchor.button : null;
    closeFromOutside(event);
  },
  true,
);
addEventListener("click", () => {
  closedOpener = null;
});
document.addEventListener("wheel", closeFromOutside, { passive: true });
addEventListener("blur", closeMenu);
addEventListener("resize", () => {
  const { button } = anchor;
  if (button?.checkVisibility({ visibilityProperty: true }) === false)
    closeMenu();
  else if (isOpen()) placeMenu();
});
