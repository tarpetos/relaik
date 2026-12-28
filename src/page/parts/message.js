import { focusStill, icon, iconButton, make } from "../tools/dom.js";
import { drawFileName } from "../tools/file.js";
import { complain } from "../tools/notice.js";
import { me } from "../tools/people.js";
import { ask } from "../tools/relay.js";
import { drawText } from "../tools/text.js";
import { startAnswer } from "./draft.js";
import { imageAddress, view } from "./viewer.js";

const VERDICTS = {
  like: { kind: "yes", given: "Liked", meaning: "Like: yes, go ahead" },
  dislike: {
    kind: "no",
    given: "Disliked",
    meaning: "Dislike: no, do not do it",
  },
};

const nameOf = (id) => `m${id}`;
export const cardIn = (room, id) => room.getElementById(nameOf(id));
export const idOf = (card) => Number(card.id.slice(1));
export const isOwn = (message) =>
  message.kind === "person" && message.from === me;

export async function judge(message, wanted) {
  const verdict = message.verdicts?.[me] === wanted ? "withdrawn" : wanted;
  try {
    await ask("POST", "/api/verdicts", { message: message.id, verdict });
  } catch (problem) {
    complain(`Not sent: ${problem.message}`);
  }
}

function drawVerdict(message, verdict) {
  const { kind, given, meaning } = VERDICTS[verdict];
  const people = Object.keys(message.verdicts ?? {}).filter(
    (person) => message.verdicts[person] === verdict,
  );
  const isOnlyMine = people.length === 1 && people[0] === me;
  const count =
    people.length > 1 ? people.length : isOnlyMine ? "" : (people[0] ?? "");
  const names = people.length ? `${given} by ${people.join(", ")}` : "";
  const look = `verdict.${kind}${people.length ? ".given" : ""}`;
  if (message.from === me) {
    if (!people.length) return "";
    const shown = make(`span.${look}`, icon(verdict), count);
    shown.title = names;
    return shown;
  }
  const button = iconButton(`button.${look}`, verdict, names || meaning, () =>
    judge(message, verdict),
  );
  button.append(count);
  button.dataset.verdict = verdict;
  button.setAttribute("aria-pressed", people.includes(me));
  return button;
}

function drawFacts(message) {
  const time = new Date(message.at);
  const clock = make(
    "time",
    time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
  );
  clock.dateTime = time.toISOString();
  clock.title = time.toLocaleString();
  return make(
    "span.facts",
    iconButton("button.answer", "answer", "Answer", () => startAnswer(message)),
    ...Object.keys(VERDICTS).map((verdict) => drawVerdict(message, verdict)),
    `#${message.id}`,
    clock,
  );
}

export function redrawFacts(card, message) {
  const old = card.querySelector(".facts");
  const { activeElement } = card.getRootNode();
  const focused = old.contains(activeElement) && activeElement.dataset.verdict;
  const facts = drawFacts(message);
  old.replaceWith(facts);
  if (focused) focusStill(facts.querySelector(`[data-verdict=${focused}]`));
}

function drawPictures(message) {
  const pictures = message.images.map((image, index) => {
    const { name, width, height } = image;
    const button = make(
      "button.picture",
      Object.assign(make("img"), {
        src: imageAddress(image),
        alt: name,
        width,
        height,
      }),
    );
    button.title = `Enlarge ${name}`;
    button.onclick = () => view(message, index);
    return button;
  });
  return make("div.pictures", ...pictures);
}

function drawPaper({ id, name, size }) {
  const link = make(
    "a.paper",
    icon("paper"),
    drawFileName(name, size),
    icon("save"),
  );
  link.href = `/files/${id}`;
  link.download = name;
  link.title = `Download ${name}`;
  return link;
}

export function drawMessage(message) {
  const { text, images, files } = message;
  const words = make("div.words", ...drawText(text));
  const content = make("div.content");
  if (words.hasChildNodes()) content.append(words);
  if (images) content.append(drawPictures(message));
  if (files) content.append(make("div.papers", ...files.map(drawPaper)));
  const last = images || files ? null : words.lastElementChild;
  (last?.matches("p") ? last : content).append(drawFacts(message));
  const card = make(isOwn(message) ? "article.own" : "article", content);
  card.id = nameOf(message.id);
  return card;
}

export function partAt(target) {
  const paper = target.closest(".paper");
  const picture = target.closest(".picture");
  const link = target.closest("a");
  const code = target.closest(".block")?.querySelector("pre");
  if (paper) return { file: { address: paper.href, name: paper.download } };
  if (link) return { link: link.href };
  if (picture) {
    const { src, alt } = picture.firstElementChild;
    const enlarge = () => picture.click();
    return { image: { address: src, name: alt, enlarge } };
  }
  return code ? { code: code.textContent } : {};
}
