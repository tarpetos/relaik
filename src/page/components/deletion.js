import { choose, current, dropChannel, messageCount } from "./channels.js";
import { stopAnswerIn } from "./draft.js";
import { focusList } from "./list.js";
import { closeMenu, closeMenuAbout } from "./menu.js";
import { forgetMessages } from "./messages.js";
import { tell } from "./notice.js";
import { ask } from "../shared/relay.js";
import { claim } from "../shared/room.js";

const {
  deletion: dialog,
  deleted: question,
  loss,
  undeleted: refusal,
  keep,
  delete: confirm,
} = claim("deletion");
let asked = null;
let deleting = null;

export const isDeletionOpen = () => dialog.open;

export function drawLoss() {
  if (!dialog.open) return;
  const count = messageCount(asked);
  const lost = count === 1 ? "1 message goes" : `${count} messages go`;
  question.textContent = `Delete #${asked}?`;
  loss.textContent = `${lost} with it, for everybody. This cannot be undone here.`;
}

export function confirmDeletion(name) {
  closeMenu();
  asked = name;
  refusal.textContent = "";
  dialog.showModal();
  drawLoss();
  keep.focus();
}

export async function loseChannel(name, by) {
  const isOwn = deleting === name;
  const wasOpen = current === name;
  if (asked === name) dialog.close();
  closeMenuAbout(name);
  dropChannel(name);
  stopAnswerIn(name);
  if (wasOpen) await choose(null);
  else if (current === null) await forgetMessages(name);
  if (wasOpen || isOwn) focusList();
  if (wasOpen && !isOwn)
    tell(`${by ?? "Somebody"} deleted #${name} and its messages`);
}

confirm.onclick = async () => {
  const name = asked;
  deleting = name;
  confirm.disabled = true;
  refusal.textContent = "";
  try {
    await ask("DELETE", `/api/channels/${encodeURIComponent(name)}`);
    await loseChannel(name);
  } catch (problem) {
    refusal.textContent = `Not deleted: ${problem.message}`;
  } finally {
    deleting = null;
    confirm.disabled = false;
  }
};
keep.onclick = () => dialog.close();
