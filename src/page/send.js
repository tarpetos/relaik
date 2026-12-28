import { current, targetChannel } from "./channels.js";
import { $, icon, iconButton, make } from "./dom.js";
import { answered, clearDraft } from "./draft.js";
import { complain, hideProblem } from "./notice.js";
import { ask, limits, upload } from "./relay.js";
import { sizeText } from "./text.js";
import { goToEnd } from "./thread.js";

const main = document.querySelector("main");
let pending = [];
let isSending = false;

const pendingOf = (kind) => pending.filter((entry) => entry.kind === kind);

function kindOf(file) {
  const { most, largest, types } = limits.images;
  const isImage = types.includes(file.type) && file.size <= largest && pendingOf("images").length < most;
  return isImage ? "images" : "files";
}

function refusalOf(file, kind) {
  const { most, largest } = limits.files;
  if (file.size > largest) return `${file.name} is larger than ${sizeText(largest)}`;
  if (!file.size) return `${file.name} is empty or a folder`;
  return kind === "files" && pendingOf("files").length >= most ? `A message has at most ${most} files` : "";
}

async function canBeShown(address) {
  const picture = new Image();
  picture.src = address;
  return picture.decode().then(
    () => true,
    () => false,
  );
}

async function addFiles(files) {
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
  $("draft").focus();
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
      : make("div.kept", icon("paper"), make("span", make("b", name), make("small", sizeText(file.size))));
  entry.shown.title = name;
  const remove = iconButton("button", "close", `Remove ${name}`, () => {
    if (!isSending) drop([entry]);
    $("draft").focus();
  });
  return make("li", entry.shown, remove);
}

function drawPending() {
  $("pending").hidden = !pending.length;
  $("pending").replaceChildren(...pending.map(drawEntry));
}

function showProgress({ kind, file, shown }, part) {
  if (kind === "images") return;
  const size = sizeText(file.size);
  shown.style.setProperty("--sent", `${part * 100}%`);
  shown.querySelector("small").textContent = part < 1 ? `${Math.floor(part * 100)} % of ${size}` : size;
}

async function sendDraft(text) {
  const channel = answered?.channel ?? current ?? targetChannel();
  const reply_to = answered?.id;
  for (const entry of pending) {
    entry.sent ??= await upload(`/${entry.kind}`, entry.file, (part) => showProgress(entry, part));
  }
  const [images, files] = ["images", "files"].map((kind) => pendingOf(kind).map((entry) => entry.sent));
  await ask("POST", "/api/messages", { channel, text, reply_to, images, files });
  clearDraft();
  drop(pending);
  goToEnd("instant");
}

$("write").onsubmit = async (event) => {
  event.preventDefault();
  const text = $("draft").value.trim();
  if (isSending || (!text && !pending.length)) return;
  hideProblem();
  isSending = true;
  try {
    await sendDraft(text);
  } catch (problem) {
    complain(`Not sent: ${problem.message}`);
  } finally {
    isSending = false;
  }
};

$("draft").onpaste = (event) => {
  if (!event.clipboardData.files.length) return;
  event.preventDefault();
  addFiles([...event.clipboardData.files]);
};
$("attach").onclick = () => $("files").click();
$("files").onchange = () => {
  addFiles([...$("files").files]);
  $("files").value = "";
};
main.ondragenter = main.ondragover = (event) => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  $("drop").hidden = false;
};
main.ondragleave = (event) => {
  if (!main.contains(event.relatedTarget)) $("drop").hidden = true;
};
main.ondrop = (event) => {
  $("drop").hidden = true;
  if (!event.dataTransfer.files.length) return;
  event.preventDefault();
  addFiles([...event.dataTransfer.files]);
};
