import { conversation } from "../shared/conversation.js";
import { make } from "../shared/dom.js";
import { openMenu } from "./menu.js";
import { face, nameTag, namesWith } from "../shared/people.js";
import { claim } from "../shared/room.js";
import { drawBrief, drawTrace } from "../shared/text.js";
import { channelNames, onChoose, onCreate, stopsFor } from "./channels.js";

const FIRST_CHANNEL = "general";
const NEEDS_LINE = /(^|\n)$/;
const EMPTY_LINE = "\u200b";
const touchscreen = matchMedia("(pointer: coarse)");
const NAME_REST = /^[\w./-]*/;
const { draft, trace, hints: list } = claim("draft");
const { answering } = claim("answering");
const { room: whereRoom, where } = claim("where");
let hints = [];
let chosen = 0;
let answered = null;
let chosenChannel = null;
let send = () => {};

export function onSend(action) {
  send = action;
}

export const draftText = () => draft.value.trim();
export const focusDraft = () => draft.focus();

export function drawDraft() {
  traceDraft();
  where.querySelector("span").textContent = targetChannel();
  whereRoom.host.hidden = answered !== null || conversation.channel !== null;
}

function targetChannel() {
  const names = channelNames();
  return (
    [chosenChannel, FIRST_CHANNEL].find((name) => names.includes(name)) ??
    names[0] ??
    FIRST_CHANNEL
  );
}

export function destination() {
  return {
    channel: answered?.channel ?? conversation.channel ?? targetChannel(),
    reply_to: answered?.id,
  };
}

function traceDraft() {
  trace.replaceChildren(
    ...drawTrace(draft.value),
    NEEDS_LINE.test(draft.value) ? EMPTY_LINE : "",
  );
  followDraft();
}

function followDraft() {
  trace.scrollTop = draft.scrollTop;
}

function setDraft(text) {
  draft.value = text;
  draft.setSelectionRange(text.length, text.length);
  traceDraft();
  draft.scrollTop = text ? draft.scrollHeight : 0;
}

export function removeSent(text, reply_to) {
  const typed = draft.value.trimStart();
  setDraft(
    typed.startsWith(text) ? typed.slice(text.length).trimStart() : typed,
  );
  if (answered?.id === reply_to) stopAnswer();
}

export function startAnswer(message) {
  answered = message;
  answering.hidden = false;
  answering
    .querySelector("span")
    .replaceChildren(nameTag(message.from), "  ", ...drawBrief(message));
  drawDraft();
  draft.focus();
}

function stopAnswer() {
  answered = null;
  answering.hidden = true;
  drawDraft();
}

export function stopAnswerIn(channel) {
  if (answered?.channel === channel) stopAnswer();
  else drawDraft();
}

export function quote(message, text) {
  const before = draft.value.trimEnd();
  const lines = text.split("\n").map((line) => `> ${line}`.trimEnd());
  startAnswer(message);
  setDraft(`${before}${before && "\n\n"}${lines.join("\n")}\n\n`);
}

export function mention(name) {
  const before = draft.value.slice(0, draft.selectionStart);
  const space = before && !/\s$/.test(before) ? " " : "";
  draft.setRangeText(
    `${space}@${name} `,
    draft.selectionStart,
    draft.selectionEnd,
    "end",
  );
  draft.focus();
  traceDraft();
}

function typedPart() {
  if (draft.selectionStart !== draft.selectionEnd) return null;
  const before = draft.value.slice(0, draft.selectionStart);
  return before.match(/(?:^|[^\w./-])@([\w./-]*)$/)?.[1] ?? null;
}

function showHints() {
  const part = typedPart();
  hints = part === null ? [] : namesWith(part);
  chosen = 0;
  drawHints();
}

function hideHints() {
  hints = [];
  drawHints();
}

function drawHint(hint, index) {
  const item = make(
    "li",
    face(hint.name),
    make("span", `@${hint.name}`),
    make("small", hint.about),
  );
  item.id = `hint${index}`;
  item.role = "option";
  item.setAttribute("aria-selected", index === chosen);
  item.onmousedown = (event) => {
    event.preventDefault();
    takeHint(hint);
  };
  return item;
}

function drawHints() {
  list.hidden = !hints.length;
  list.replaceChildren(...hints.map(drawHint));
  if (hints.length)
    draft.setAttribute("aria-activedescendant", `hint${chosen}`);
  else draft.removeAttribute("aria-activedescendant");
  list.children[chosen]?.scrollIntoView({ block: "nearest" });
}

function takeHint(hint) {
  const caret = draft.selectionStart;
  const part = typedPart();
  const [rest] = draft.value.slice(caret).match(NAME_REST);
  const word = (part + rest).toLowerCase();
  const isInName = part && hint.name.toLowerCase().includes(word);
  const end = isInName ? caret + rest.length : caret;
  draft.setRangeText(`${hint.name} `, caret - part.length, end, "end");
  traceDraft();
  hideHints();
}

function stepHints(step) {
  chosen = (chosen + step + hints.length) % hints.length;
  drawHints();
}

const HINT_KEYS = {
  ArrowDown: () => stepHints(1),
  ArrowUp: () => stepHints(-1),
  Enter: () => takeHint(hints[chosen]),
  Tab: () => takeHint(hints[chosen]),
  Escape: hideHints,
};

draft.oninput = () => {
  traceDraft();
  showHints();
};
draft.onscroll = followDraft;
draft.onblur = hideHints;
draft.onclick = showHints;
draft.onselectionchange = () => {
  if (hints.length) showHints();
};
draft.onkeydown = (event) => {
  if (event.isComposing || event.shiftKey) return;
  const steer = hints.length ? HINT_KEYS[event.key] : null;
  if (steer) steer();
  else if (event.key === "Enter" && !touchscreen.matches) send();
  else {
    if (event.key === "Escape") stopAnswer();
    return;
  }
  event.preventDefault();
};
answering.querySelector("button").onclick = stopAnswer;
where.onclick = () => {
  const names = channelNames();
  const take = (name) => {
    chosenChannel = name;
    drawDraft();
    draft.focus();
  };
  openMenu(
    stopsFor(names.length ? names : [FIRST_CHANNEL], targetChannel(), take),
    { button: where },
  );
};
onChoose(stopAnswer);
onCreate(focusDraft);
