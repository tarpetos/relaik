import { isOwn } from "./message.js";

const NAME = document.title;
let count = 0;

function drawTab() {
  document.title = count ? `(${count}) ${NAME}` : NAME;
}

export function countInTab(entries) {
  if (!document.hidden) return;
  count += entries.filter((entry) => !entry.verdict && !isOwn(entry)).length;
  drawTab();
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  count = 0;
  drawTab();
});
