import { claim } from "../shared/room.js";
import { ask } from "../shared/relay.js";

const { login, token, refused } = claim("login");
let enter = async () => {};

export const isLoginShown = () => !login.hidden;

export function onEnter(action) {
  enter = action;
}

export function showLogin(problem = "") {
  login.hidden = false;
  refused.textContent = problem;
  token.focus();
}

export function hideLogin() {
  login.hidden = true;
}

login.onsubmit = async (event) => {
  event.preventDefault();
  refused.textContent = "";
  try {
    await ask("POST", "/api/login", { token: token.value });
    token.value = "";
    await enter();
  } catch (problem) {
    refused.textContent = problem.message;
  }
};
