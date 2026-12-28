import { copy, icon, iconButton, label, make } from "./dom.js";
import { isKnown } from "./people.js";

const DEEPEST_QUOTE = 4;
const DEEPEST_ITEM = 4;
const LONGEST_BRIEF = 600;
const COPIED = 1600;
const PHRASE =
  /`(?<code>[^`\n]+)`|\*\*(?<bold>[^*\n]+)\*\*|(?<address>https?:\/\/[^\s<>"'`]*[^\s<>"'`.,;:!?)\]])|(?<![\w./-])@(?<name>[\w./-]*[\w-])/g;
const CODE_BLOCK = /```([^\n`]*)\n([\s\S]*?)```/;
const QUOTE = /^\s*> ?/;
const ITEM = /^(\s*)([-*•]|\d{1,3}[.)])\s+(.+)/;
const TITLE = /^#{1,4}\s+(.+)/;
const ROW = /^\s*\|.*\|\s*$/;
const RULE_CELL = /^:?-+:?$/;

function linkTo(address) {
  const link = make("a", address);
  link.href = address;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

function drawMatch(match, detail) {
  const [whole] = match;
  const { code, bold, address, name } = match.groups;
  if (code) return make("code", detail === "exact" ? whole : code);
  if (bold && detail === "exact")
    return make("span", "**", ...phrase(bold, detail), "**");
  if (bold) return make("strong", ...phrase(bold, detail));
  if (address && detail === "full") return linkTo(address);
  if (name && isKnown(name)) return make("span.at", whole);
  return whole;
}

function phrase(text, detail = "full") {
  const parts = [];
  let from = 0;
  for (const match of text.matchAll(PHRASE)) {
    parts.push(text.slice(from, match.index), drawMatch(match, detail));
    from = match.index + match[0].length;
  }
  return [...parts, text.slice(from)].filter((part) => part !== "");
}

function drawCode(text, language) {
  let timer;
  const show = (state, picture, words) => {
    button.className = state;
    button.replaceChildren(icon(picture));
    label(button, words);
  };
  const button = iconButton("button", "copy", "Copy", async () => {
    const isCopied = await copy(text);
    clearTimeout(timer);
    button.className = "";
    void button.offsetWidth;
    if (isCopied) show("done", "done", "Copied");
    else show("undone", "close", "Not copied");
    timer = setTimeout(() => show("back", "copy", "Copy"), COPIED);
  });
  return make(
    "div.block",
    make("div", make("span", language), button),
    make("pre", make("code", text)),
  );
}

const cellsOf = (row) =>
  row
    .trim()
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());
const isRule = (cells) => cells.every((cell) => RULE_CELL.test(cell));

function drawTable(lines) {
  const rows = lines.map(cellsOf);
  const rule = rows.find(isRule) ?? [];
  const hasHead = isRule(rows[1]);
  const drawCell = (text, column, isHead) => {
    const kind = isHead ? "th" : "td";
    return make(
      /^-+:$/.test(rule[column]) ? `${kind}.right` : kind,
      ...phrase(text),
    );
  };
  const drawRow = (cells, index) =>
    make(
      "tr",
      ...cells.map((text, column) =>
        drawCell(text, column, hasHead && index === 0),
      ),
    );
  return make(
    "div.table",
    make("table", ...rows.filter((cells) => !isRule(cells)).map(drawRow)),
  );
}

function drawItem([, indent, sign, text]) {
  const item = make(
    "div.item",
    make("span", /\d/.test(sign) ? sign : "•"),
    make("span", ...phrase(text)),
  );
  item.style.setProperty("--deep", Math.min(DEEPEST_ITEM, indent.length >> 1));
  return item;
}

function drawLine(line) {
  const item = line.match(ITEM);
  const title = line.match(TITLE);
  if (item) return drawItem(item);
  return title && make("div.title", ...phrase(title[1]));
}

function drawProse(text) {
  const nodes = [];
  let lines = [];
  let isTable = false;
  const flush = () => {
    if (isTable && lines.length > 1) nodes.push(drawTable(lines));
    else if (lines.length) nodes.push(make("p", ...phrase(lines.join("\n"))));
    lines = [];
  };
  for (const line of text.split("\n")) {
    const isRow = ROW.test(line);
    const single = isRow ? null : drawLine(line);
    if (isRow !== isTable || single || !line.trim()) flush();
    isTable = isRow;
    if (single) nodes.push(single);
    else if (line.trim()) lines.push(line);
  }
  flush();
  return nodes;
}

function drawUnquoted(text) {
  const parts = text.split(CODE_BLOCK);
  const nodes = [];
  for (let at = 0; at < parts.length; at += 3) {
    const [prose, language, code] = parts.slice(at, at + 3);
    nodes.push(...drawProse(prose));
    if (code !== undefined)
      nodes.push(drawCode(code.replace(/\n$/, ""), language.trim() || "code"));
  }
  return nodes;
}

const turnsCode = (line) => line.split("```").length % 2 === 0;

function linesOf(text) {
  let isCode = false;
  return text.split("\n").map((line) => {
    const isQuote = !isCode && QUOTE.test(line);
    const turns = !isQuote && turnsCode(line);
    const isInCode = isCode || turns;
    if (turns) isCode = !isCode;
    return { line, isQuote, isCode: isInCode };
  });
}

export function drawText(text, depth = 0) {
  if (depth === DEEPEST_QUOTE) return drawUnquoted(text);
  const runs = [];
  for (const { line, isQuote } of linesOf(text)) {
    if (runs.at(-1)?.isQuote !== isQuote) runs.push({ isQuote, lines: [] });
    runs.at(-1).lines.push(isQuote ? line.replace(QUOTE, "") : line);
  }
  return runs.flatMap(({ isQuote, lines }) => {
    const part = lines.join("\n");
    return isQuote
      ? make("blockquote", ...drawText(part, depth + 1))
      : drawUnquoted(part);
  });
}

export function drawTrace(text) {
  const parts = linesOf(text).flatMap(({ line, isQuote, isCode }) => {
    if (isCode) return ["\n", make("code", line)];
    const words = phrase(line, "exact");
    return ["\n", ...(isQuote ? [make("span.cited", ...words)] : words)];
  });
  return parts.slice(1);
}

function drawBriefLine(line) {
  const text = line
    .replace(/^\s*(?:#{1,4}|[-*•])\s+/, "")
    .replace(/^\s*\||\|\s*$/g, "");
  return text.replace(/\s*\|\s*/g, ", ").trim();
}

export function drawBrief({ text, files, images }) {
  if (!text) return [files?.[0].name ?? (images ? "Image" : "")];
  const start = text.slice(0, 2000);
  const own =
    start.replace(/^\s*>.*$/gm, "").trim() ||
    start.replace(/^\s*(?:> ?)+/gm, "");
  const parts = own
    .slice(0, LONGEST_BRIEF)
    .split(/```[^\n`]*\n([\s\S]*?)(?:```|$)/);
  return parts.flatMap((part, index) => {
    if (index % 2)
      return [" ", make("code", part.trim().replace(/\s+/g, " ")), " "];
    const lines = part
      .split("\n")
      .filter((line) => !/^\s*\|[\s|:-]+\|\s*$/.test(line));
    return phrase(lines.map(drawBriefLine).join(" "), "brief");
  });
}

export function plainOf(text) {
  return text
    .replace(/```[^\n`]*(?:\n|$)/g, " ")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/^\s*(?:> ?)+/gm, "")
    .replace(/^\s*#{1,4}\s+/gm, "")
    .replace(/\s+/g, " ");
}

export function sizeText(size) {
  if (size < 1024) return `${size} bytes`;
  return size < 1048576
    ? `${Math.round(size / 1024)} KB`
    : `${(size / 1048576).toFixed(1)} MB`;
}
