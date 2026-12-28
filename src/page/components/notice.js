import { copy } from "../shared/dom.js";
import { claim, rememberFocus } from "../shared/room.js";

const SHORT = 1600;
const { notice } = claim("notice");
const { failed } = claim("problem");
let timer = 0;
let giveFocusBack = () => {};

export function tell(text) {
  clearTimeout(timer);
  giveFocusBack = rememberFocus();
  notice.firstElementChild.textContent = text;
  notice.hidden = false;
}

export function hideNotice() {
  notice.hidden = true;
}

export async function copyAndTell(text, what) {
  tell(
    (await copy(text)) ? `${what} copied` : "The browser did not allow copying",
  );
  timer = setTimeout(hideNotice, SHORT);
}

export function complain(problem) {
  failed.textContent = typeof problem === "string" ? problem : problem.message;
  failed.hidden = false;
}

export function hideProblem() {
  failed.hidden = true;
}

notice.lastElementChild.onclick = () => {
  hideNotice();
  giveFocusBack();
};
