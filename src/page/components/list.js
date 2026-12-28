import { conversation } from "../shared/conversation.js";
import { focusStill } from "../shared/dom.js";
import { complain } from "./notice.js";
import { claim } from "../shared/room.js";

const NEAR_EDGE = 800;
const AT_END = 4;
const FAR = 120;
const { room, stage, list, end } = claim("list");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

let lastTop = 0;
let lastSize = "";
let openMenu = () => {};

export function onMenu(action) {
  openMenu = action;
}

const leftBelow = () => list.scrollHeight - list.clientHeight - list.scrollTop;
const sizeNow = () =>
  [list.scrollHeight, list.clientHeight, list.clientWidth].join();

export const focusList = () => focusStill(list);
export const topEdge = () => list.getBoundingClientRect().top;
export const isFarFromEnd = () => leftBelow() > FAR;

function rememberPlace() {
  lastTop = list.scrollTop;
  lastSize = sizeNow();
}

function drawEnd() {
  const { follows, hasNewer, newCount } = conversation;
  const isNeeded = !follows && (hasNewer || newCount > 0 || isFarFromEnd());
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

export function stay() {
  if (conversation.follows) list.scrollTop = list.scrollHeight;
  rememberPlace();
  stage.style.setProperty("--bar", `${list.offsetWidth - list.clientWidth}px`);
  drawEnd();
}

export function keepPlace(change, edgeNow) {
  const before = edgeNow();
  change();
  if (!conversation.follows) list.scrollTop += edgeNow() - before;
  stay();
}

export function scrollAway(scroll) {
  conversation.leaveEnd();
  stay();
  scroll();
  onScroll();
}

export function goToEnd(behavior) {
  if (conversation.hasNewer) return conversation.load().catch(complain);
  const isSmooth = behavior === "smooth" && !reducedMotion.matches;
  conversation.follow();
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
  if (leftBelow() <= AT_END && !conversation.hasNewer) conversation.follow();
  else if (top < lastTop) conversation.leaveEnd();
  lastTop = top;
  if (top < NEAR_EDGE && !conversation.follows)
    conversation.loadOlder().catch(complain);
  if (leftBelow() < NEAR_EDGE) conversation.loadNewer().catch(complain);
  drawEnd();
}

list.onscroll = onScroll;
room.addEventListener("contextmenu", (event) => openMenu(event));
end.onclick = () => goToEnd("smooth");
conversation.addEventListener("received", stay);
new ResizeObserver(stay).observe(list);
