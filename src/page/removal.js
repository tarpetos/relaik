import { choose, current, dropChannel, messagesIn } from "./channels.js";
import { $ } from "./dom.js";
import { stopAnswerIn } from "./draft.js";
import { focusList, forgetMessages } from "./list.js";
import { closeMenu, closeMenuAbout } from "./menu.js";
import { tell } from "./notice.js";
import { ask } from "./relay.js";

const dialog = $("removal");
let asked = null;
let removing = null;

export function drawLoss() {
  if (!dialog.open) return;
  const count = messagesIn(asked);
  const loss = count === 1 ? "1 message goes" : `${count} messages go`;
  $("removed").textContent = `Delete #${asked}?`;
  $("loss").textContent = `${loss} with it, for everybody. This cannot be undone here.`;
}

export function confirmRemoval(name) {
  closeMenu();
  asked = name;
  $("unremoved").textContent = "";
  dialog.showModal();
  drawLoss();
  $("keep").focus();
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
  if (wasOpen && !isOwn) tell(`${by ?? "Somebody"} deleted #${name} and its messages`);
}

$("remove").onclick = async () => {
  const name = asked;
  removing = name;
  $("remove").disabled = true;
  $("unremoved").textContent = "";
  try {
    await ask("DELETE", `/api/channels/${encodeURIComponent(name)}`);
    await loseChannel(name);
  } catch (problem) {
    $("unremoved").textContent = `Not deleted: ${problem.message}`;
  } finally {
    removing = null;
    $("remove").disabled = false;
  }
};
$("keep").onclick = () => dialog.close();
