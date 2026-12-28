import { conversation } from "../shared/conversation.js";
import {
  destination,
  draftText,
  focusDraft,
  onSend,
  removeSent,
} from "./draft.js";
import { goToEnd } from "./list.js";
import { icon, iconButton, make } from "../shared/dom.js";
import { drawFileName, sizeText } from "../shared/file.js";
import { complain, hideProblem } from "./notice.js";
import { ask, limits, upload } from "../shared/relay.js";
import { claim } from "../shared/room.js";

const { room, pending: shelf, attach, files: input, send } = claim("write");
let pending = [];
let isSending = false;

export const hasUnsentMessage = () => draftText() !== "" || pending.length > 0;
const pendingOf = (kind) => pending.filter((entry) => entry.kind === kind);

function kindOf(file) {
  const { most, largest, types } = limits.images;
  const isImage =
    types.includes(file.type) &&
    file.size <= largest &&
    pendingOf("images").length < most;
  return isImage ? "images" : "files";
}

function refusalOf(file, kind) {
  const { most, largest } = limits.files;
  if (file.size > largest)
    return `${file.name} is larger than ${sizeText(largest)}`;
  if (!file.size) return `${file.name} is empty or a folder`;
  return kind === "files" && pendingOf("files").length >= most
    ? `A message has at most ${most} files`
    : "";
}

function canBeShown(address) {
  const picture = new Image();
  picture.src = address;
  return picture.decode().then(
    () => true,
    () => false,
  );
}

export async function addFiles(files) {
  hideProblem();
  for (const file of files) {
    const kind = kindOf(file);
    const refusal = refusalOf(file, kind);
    if (refusal) {
      complain(refusal);
      continue;
    }
    const entry = { file, kind, name: file.name || "file", address: "" };
    pending.push(entry);
    if (kind === "files") continue;
    entry.address = URL.createObjectURL(file);
    if (!(await canBeShown(entry.address))) entry.kind = "files";
  }
  drawPending();
  focusDraft();
}

function drop(entries) {
  entries.forEach(({ address }) => URL.revokeObjectURL(address));
  pending = pending.filter((entry) => !entries.includes(entry));
  drawPending();
}

function drawEntry(entry) {
  const { kind, name, file, address } = entry;
  entry.shown =
    kind === "images"
      ? Object.assign(make("img"), { src: address, alt: name })
      : make("div.file", icon("paper"), drawFileName(name, file.size));
  entry.shown.title = name;
  const remove = iconButton("button", "close", `Remove ${name}`, () => {
    if (!isSending) drop([entry]);
    focusDraft();
  });
  return make("li", entry.shown, remove);
}

function drawPending() {
  shelf.hidden = !pending.length;
  shelf.replaceChildren(...pending.map(drawEntry));
}

function showProgress({ kind, file, shown }, part) {
  if (kind === "images") return;
  const size = sizeText(file.size);
  shown.style.setProperty("--sent", `${part * 100}%`);
  shown.querySelector("small").textContent =
    part < 1 ? `${Math.floor(part * 100)} % of ${size}` : size;
}

async function sendDraft(text) {
  const place = destination();
  const { channel } = conversation;
  const entries = [...pending];
  for (const entry of entries) {
    entry.sent ??= await upload(`/${entry.kind}`, entry.file, (part) =>
      showProgress(entry, part),
    );
  }
  const sentOf = (kind) =>
    entries.filter((entry) => entry.kind === kind).map((entry) => entry.sent);
  await ask("POST", "/api/messages", {
    ...place,
    text,
    images: sentOf("images"),
    files: sentOf("files"),
  });
  removeSent(text, place.reply_to);
  drop(entries);
  if (conversation.channel === channel) goToEnd("instant");
}

async function trySend() {
  const text = draftText();
  if (isSending || !hasUnsentMessage()) return;
  hideProblem();
  isSending = true;
  try {
    await sendDraft(text);
  } catch (problem) {
    complain(`Not sent: ${problem.message}`);
  } finally {
    isSending = false;
  }
}

send.onclick = trySend;
onSend(trySend);

room.addEventListener("paste", (event) => {
  if (!event.clipboardData.files.length) return;
  event.preventDefault();
  addFiles([...event.clipboardData.files]);
});
attach.onclick = () => input.click();
input.onchange = () => {
  addFiles([...input.files]);
  input.value = "";
};
