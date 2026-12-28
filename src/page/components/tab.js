import { isOwn } from "./message.js";

const TITLE = document.title;
let count = 0;

function drawTitle() {
  document.title = count ? `(${count}) ${TITLE}` : TITLE;
}

export function countInTab(entries) {
  if (!document.hidden) return;
  count += entries.filter((entry) => !entry.verdict && !isOwn(entry)).length;
  drawTitle();
}

document.addEventListener("visibilitychange", () => {
  count = 0;
  drawTitle();
});
