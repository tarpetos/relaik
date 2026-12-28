import { choose, current, dropChannel, messagesIn } from "./channels.js";
import { $, focusStill } from "./dom.js";
import { answered, stopAnswer } from "./draft.js";
import { closeMenu, closeMenuAbout } from "./menu.js";
import { tell } from "./notice.js";
import { ask } from "./relay.js";
import { forgetMessages } from "./thread.js";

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
  if (answered?.channel === name) stopAnswer();
  if (asked === name) dialog.close();
  closeMenuAbout(name);
  dropChannel(name);
  if (wasOpen || (isOwn && current !== null)) {
    await choose(null);
    focusStill($("list"));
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
