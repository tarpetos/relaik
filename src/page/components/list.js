import { focusStill } from "../shared/dom.js";
import { claim } from "../shared/room.js";

const NEAR_EDGE = 800;
const AT_END = 4;
const FAR = 120;
const { room, stage, list, end } = claim("list");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

let follows = true;
let newCount = 0;
let lastTop = 0;
let lastSize = "";
let messages;

export function fillList(loaded) {
  messages = loaded;
}

const leftBelow = () => list.scrollHeight - list.clientHeight - list.scrollTop;
const sizeNow = () =>
  [list.scrollHeight, list.clientHeight, list.clientWidth].join();

export const focusList = () => focusStill(list);
export const topEdge = () => list.getBoundingClientRect().top;
export const isFarFromEnd = () => leftBelow() > FAR;

export function countNew() {
  if (follows && !messages.hasNewer()) return 0;
  return ++newCount;
}

export function limitNewCount(most) {
  newCount = Math.min(newCount, most);
}

function rememberPlace() {
  lastTop = list.scrollTop;
  lastSize = sizeNow();
}

function drawEnd() {
  const isNeeded =
    !follows && (messages.hasNewer() || newCount > 0 || isFarFromEnd());
  if (!isNeeded && room.activeElement === end) focusStill(list);
  end.hidden = !isNeeded;
  end.classList.toggle("counts", newCount > 0);
  end.firstElementChild.textContent = newCount ? `${newCount} new` : "";
  end.setAttribute(
    "aria-label",
    newCount ? `${newCount} new, go to the end` : "Go to the end",
  );
  end.title = "Go to the end";
}

function follow() {
  follows = true;
  newCount = 0;
}

export function stay() {
  if (follows) list.scrollTop = list.scrollHeight;
  rememberPlace();
  stage.style.setProperty("--bar", `${list.offsetWidth - list.clientWidth}px`);
  drawEnd();
}

export function keepPlace(change, edgeNow) {
  const before = edgeNow();
  change();
  if (!follows) list.scrollTop += edgeNow() - before;
  stay();
}

export function leaveEnd(scroll) {
  follows = false;
  stay();
  scroll();
  onScroll();
}

export function goToEnd(behavior) {
  if (messages.hasNewer()) return messages.load();
  const isSmooth = behavior === "smooth" && !reducedMotion.matches;
  follow();
  if (isSmooth && leftBelow() > list.clientHeight)
    list.scrollTop = list.scrollHeight - 2 * list.clientHeight;
  list.scrollTo({
    top: list.scrollHeight,
    behavior: isSmooth ? "smooth" : "instant",
  });
  rememberPlace();
  drawEnd();
}

function onScroll() {
  if (sizeNow() !== lastSize) return stay();
  const top = list.scrollTop;
  if (leftBelow() <= AT_END && !messages.hasNewer()) follow();
  else if (top < lastTop) follows = false;
  lastTop = top;
  if (top < NEAR_EDGE && !follows) messages.loadOlder();
  if (leftBelow() < NEAR_EDGE) messages.loadNewer();
  drawEnd();
}

list.onscroll = onScroll;
room.addEventListener("contextmenu", (event) => messages.openMenu(event));
end.onclick = () => goToEnd("smooth");
new ResizeObserver(stay).observe(list);
