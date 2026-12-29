import { copy, icon, iconButton, label, make } from "./dom.js";
import { isKnown } from "./people.js";

const DEEPEST_QUOTE = 4;
const DEEPEST_ITEM = 4;
const LONGEST_BRIEF = 600;
const COPIED = 1600;
const CODE = /`(?<code>[^`\n]+)`/;
const NAMED_LINK =
  /!?\[(?<label>(?:[^[\]\n]|\[[^[\]\n]*\])+)\]\((?<target>https?:\/\/(?:[^\s<>"'`()]|\([^\s<>"'`()]*\))+)(?:\s+"[^"\n]*")?\)/;
const BOLD =
  /\*\*(?<bold>[^*\n]+|(?:`[^`\n]+`|[^*`\n]|\*(?![\s.,;:)/])[^*\n]+(?<![\s(/])\*)+)\*\*/;
const ITALIC =
  /(?<=^|[\s(|“‘«—–])\*(?![\s.,;:)/\]}>|_-])(?<italic>(?:`[^`\n]+`|[^*`\n]|\*\*[^*\n]+\*\*)+)(?<![\s(/])\*(?=$|[\s,;:!?)|"'”’»…—–]|\.(?!\w))/;
const ADDRESS =
  /(?<address>https?:\/\/(?:[^\s<>"'`()]|\([^\s<>"'`()]*\))*(?:[^\s<>"'`.,;:!?()\]]|\([^\s<>"'`()]*\)))/;
const NAME = /(?<![\w./-])@(?<name>[\w./-]*[\w-])/;
const PHRASE = new RegExp(
  [CODE, NAMED_LINK, BOLD, ITALIC, ADDRESS, NAME]
    .map(({ source }) => source)
    .join("|"),
  "g",
);
const CODE_BLOCK = /```([^\n`]*)\n([\s\S]*?)```/;
const FENCED_CODE = /```[^\n`]*\n([\s\S]*?)(?:```|$)/;
const QUOTE = /^\s*> ?/;
const QUOTES = /^\s*(?:> ?)+/gm;
const ITEM = /^(\s*)([-*•]|\d{1,3}[.)])\s+(.+)/;
const TITLE = /^#{1,4}\s+(.+)/;
const FRAMED_ROW = /^\s*\|.*\|\s*$/;
const RULE_CELL = /^:?-+:?$/;
const RULE_LINE = /^[\s|:-]*\|[\s|:-]*$/;

function linkTo(address, ...words) {
  const link = make("a", ...words);
  link.href = address;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

function drawMatch(match, detail) {
  const [whole] = match;
  const {
    code,
    label: words,
    target,
    bold,
    italic,
    address,
    name,
  } = match.groups;
  if (code) return make("code", detail === "exact" ? whole : code);
  if (words && detail === "exact") return whole;
  if (words && detail === "brief")
    return make("span", ...phrase(words, detail));
  if (words) return linkTo(target, ...phrase(words, "brief"));
  if (bold && detail === "exact")
    return make("span", "**", ...phrase(bold, detail), "**");
  if (bold) return make("strong", ...phrase(bold, detail));
  if (italic && detail === "exact")
    return make("span", "*", ...phrase(italic, detail), "*");
  if (italic) return make("em", ...phrase(italic, detail));
  if (address && detail === "full") return linkTo(address, address);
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
    .replace(/^\||(?<!\\)\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replaceAll("\\|", "|").trim());
const isRule = (cells) => cells.every((cell) => RULE_CELL.test(cell));
const isWhole = (cell) => cell !== "" && cell.split("`").length % 2 === 1;

function rowTestFor(first, second) {
  const width = cellsOf(first).length;
  const isPlain = (line) => !ITEM.test(line) && !TITLE.test(line);
  const isWide = (line) => cellsOf(line).length === width;
  if (FRAMED_ROW.test(first)) return (line) => FRAMED_ROW.test(line);
  if (width === 1 || !isPlain(first)) return () => false;
  if (isWide(second) && isRule(cellsOf(second)))
    return (line) => cellsOf(line).length > 1;
  return (line) =>
    width > 2 && isWide(line) && isPlain(line) && cellsOf(line).every(isWhole);
}

function tableEnd(lines, start) {
  const isRow = rowTestFor(lines[start], lines[start + 1] ?? "");
  let end = start;
  while (end < lines.length && isRow(lines[end])) end++;
  return end - start > 1 ? end : start;
}

function drawTable(lines) {
  const rows = lines.map(cellsOf);
  const hasHead = isRule(rows[1]);
  const [rule] = hasHead ? rows.splice(1, 1) : [[]];
  const drawCell = (text, column, kind) => {
    return make(
      /^-+:$/.test(rule[column]) ? `${kind}.right` : kind,
      ...phrase(text),
    );
  };
  const drawRow = (cells, index) =>
    make(
      "tr",
      ...cells.map((text, column) =>
        drawCell(text, column, hasHead && index === 0 ? "th" : "td"),
      ),
    );
  return make("div.table", make("table", ...rows.map(drawRow)));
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
  const lines = text.split("\n");
  const nodes = [];
  let paragraph = [];
  const flush = () => {
    if (paragraph.length)
      nodes.push(make("p", ...phrase(paragraph.join("\n"))));
    paragraph = [];
  };
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    const end = tableEnd(lines, index);
    const single =
      end > index ? drawTable(lines.slice(index, end)) : drawLine(line);
    if (single || !line.trim()) flush();
    if (single) nodes.push(single);
    else if (line.trim()) paragraph.push(line);
    index = Math.max(index + 1, end);
  }
  flush();
  return nodes;
}

function drawUnquoted(text) {
  const parts = text.split(CODE_BLOCK);
  const nodes = [];
  for (let index = 0; index < parts.length; index += 3) {
    const [prose, language, code] = parts.slice(index, index + 3);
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
    const isFence = !isQuote && turnsCode(line);
    const isInCode = isCode || isFence;
    if (isFence) isCode = !isCode;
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
  return text
    .replace(/\s*(?<!\\)\|\s*/g, ", ")
    .replaceAll("\\|", "|")
    .trim();
}

export function drawBrief({ text, files, images }) {
  if (!text) return [files?.[0].name ?? (images ? "Image" : "")];
  const start = text.slice(0, 2000);
  const own =
    start.replace(/^\s*>.*$/gm, "").trim() || start.replace(QUOTES, "");
  const parts = own.slice(0, LONGEST_BRIEF).split(FENCED_CODE);
  return parts.flatMap((part, index) => {
    if (index % 2)
      return [" ", make("code", part.trim().replace(/\s+/g, " ")), " "];
    const lines = part.split("\n").filter((line) => !RULE_LINE.test(line));
    return phrase(lines.map(drawBriefLine).join(" "), "brief");
  });
}

function plainProse(text) {
  const prose = text.replace(/^\s*#{1,4}\s+/gm, "");
  return make("p", ...phrase(prose, "brief")).textContent;
}

export function plainOf(text) {
  return text
    .replace(QUOTES, "")
    .split(FENCED_CODE)
    .map((part, index) => (index % 2 ? part : plainProse(part)))
    .join(" ")
    .replace(/\s+/g, " ");
}
