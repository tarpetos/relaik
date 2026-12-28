import { choose, current, dropChannel, messageCount } from "./channels.js";
import { stopAnswerIn } from "./draft.js";
import { focusList, forgetMessages } from "./list.js";
import { closeMenu, closeMenuAbout } from "./menu.js";
import { tell } from "./notice.js";
import { ask } from "../shared/relay.js";
import { claim } from "../shared/room.js";

const {
  removal: dialog,
  removed: question,
  loss,
  unremoved: refusal,
  keep,
  remove,
} = claim("removal");
let asked = null;
let removing = null;

export const isRemovalOpen = () => dialog.open;

export function drawLoss() {
  if (!dialog.open) return;
  const count = messageCount(asked);
  const lost = count === 1 ? "1 message goes" : `${count} messages go`;
  question.textContent = `Delete #${asked}?`;
  loss.textContent = `${lost} with it, for everybody. This cannot be undone here.`;
}

export function confirmRemoval(name) {
  closeMenu();
  asked = name;
  refusal.textContent = "";
  dialog.showModal();
  drawLoss();
  keep.focus();
}

export async function loseChannel(name, by) {
  const isOwn = removing === name;
  const wasOpen = current === name;
  if (asked === name) dialog.close();
  closeMenuAbout(name);
  dropChannel(name);
  stopAnswerIn(name);
  if (wasOpen || (isOwn && current !== null)) {
    await choose(null);
    focusList();
  } else if (current === null) await forgetMessages(name);
  if (wasOpen && !isOwn)
    tell(`${by ?? "Somebody"} deleted #${name} and its messages`);
}

remove.onclick = async () => {
  const name = asked;
  removing = name;
  remove.disabled = true;
  refusal.textContent = "";
  try {
    await ask("DELETE", `/api/channels/${encodeURIComponent(name)}`);
    await loseChannel(name);
  } catch (problem) {
    refusal.textContent = `Not deleted: ${problem.message}`;
  } finally {
    removing = null;
    remove.disabled = false;
  }
};
keep.onclick = () => dialog.close();
