import { $, copy, focusStill } from "./dom.js";

const SHORT = 1600;
let timer = 0;
let opener = null;

export function tell(text) {
  clearTimeout(timer);
  opener = document.activeElement;
  $("notice").firstElementChild.textContent = text;
  $("notice").hidden = false;
}

export function hideNotice() {
  $("notice").hidden = true;
}

export async function copyAndTell(text, what) {
  tell(
    (await copy(text)) ? `${what} copied` : "The browser did not allow copying",
  );
  timer = setTimeout(hideNotice, SHORT);
}

export function complain(problem) {
  $("failed").textContent =
    typeof problem === "string" ? problem : problem.message;
  $("failed").hidden = false;
}

export function hideProblem() {
  $("failed").hidden = true;
}

$("notice").lastElementChild.onclick = () => {
  hideNotice();
  focusStill(opener);
};
