import { focusStill, icon, make, placeInWindow } from "../shared/dom.js";
import { claim, rememberFocus } from "../shared/room.js";

const GAP = 8;
const { room, options: menu } = claim("menu");
let giveFocusBack = () => {};
let subject = null;
let opener = null;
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

export function openMenu(
  entries,
  { left, top, bottom = top, about = null, button },
) {
  if (button && button === closedOpener) return;
  closeMenu();
  opener = button;
  giveFocusBack = rememberFocus();
  subject = about;
  menu.replaceChildren(...entries.filter(Boolean).map(drawEntry));
  menu.showPopover();
  placeInWindow(menu, left);
  const hasRoomBelow = bottom + menu.offsetHeight + GAP <= innerHeight;
  menu.style.top = `${Math.max(GAP, hasRoomBelow ? bottom : top - menu.offsetHeight)}px`;
  const first = menu.querySelector(".chosen") ?? menu.firstElementChild;
  focusStill(first);
  first.scrollIntoView({ block: "nearest" });
}

export function placeBeside(button, gap = GAP) {
  const { left, top, bottom } = button.getBoundingClientRect();
  return { button, left, top: top - gap, bottom: bottom + gap };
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

export function closeMenu() {
  if (menu.matches(":popover-open")) menu.hidePopover();
}

export function closeMenuAbout(name) {
  if (subject === name) closeMenu();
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
    closedOpener = isLeft && menu.matches(":popover-open") ? opener : null;
    closeFromOutside(event);
  },
  true,
);
addEventListener("click", () => {
  closedOpener = null;
});
document.addEventListener("wheel", closeFromOutside, { passive: true });
addEventListener("blur", closeMenu);
addEventListener("resize", closeMenu);
