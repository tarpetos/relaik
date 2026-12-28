"use strict";
const $ = id => document.getElementById(id);
const PAGE_SIZE = 60;
const NEAR_EDGE = 800;
const NEAR = 2 * 60 * 1000;
const TOGETHER = 10 * 60 * 1000;
const AT_END = 4;
const FAR = 120;
const LARGEST_IMAGE = 5 * 1024 * 1024;
const MOST_IMAGES = 4;
const LARGEST_FILE = 512 * 1024 * 1024;
const MOST_FILES = 10;
const LOST_AFTER = 2500;
const SLEPT = 30 * 1000;
const GLIDE = 250;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const PEOPLE_COLORS = 6;
const LONGEST_NAME = 32;
const EVERYBODY = "all";
const FIRST_CHANNEL = "general";
const FOLDED = "folded";
const MOST_RESULTS = 100;
const SHOWN_BEFORE = 60;
const SHOWN_TEXT = 400;
const DEEPEST_QUOTE = 4;
const QUOTE_MARK = /^\s*> ?/;
const VERDICTS = { like: "Like: yes, go ahead", dislike: "Dislike: no, do not do it" };
const isCalm = matchMedia("(prefers-reduced-motion: reduce)");
let me = "", channel = null, lastTarget = null, answered = null, source = null, newest = 0;
let messages = [], present = [], hints = [], chosen = 0, pending = [], shownImages = [], shownImage = 0;
let tail = null, follows = true, lastTop = 0, waiting = 0, firstNew = null, isSending = false;
let hasOlder = false, hasNewer = false, olderLoad = null, newerLoad = null, loading = 0, loaded;
const unseen = new Map(), unmade = new Set(), colors = new Map(), arrivals = new Set();
let seeksAll = false, seeking = 0, seekTimer = 0, noticeTimer = 0, menuFrom = null;
let channels = [], removing = null, wasLost = false;
let lostTimer = 0, glideTimer = 0, hiddenAt = 0, lastSize = "";

function make(tag, className, ...content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...content.map(part => typeof part === "number" ? String(part) : part));
  return node;
}

function icon(name) {
  const space = "http://www.w3.org/2000/svg";
  const picture = document.createElementNS(space, "svg"), use = document.createElementNS(space, "use");
  picture.setAttribute("class", "icon");
  picture.setAttribute("aria-hidden", "true");
  use.setAttribute("href", "#i-" + name);
  picture.append(use);
  return picture;
}

function iconButton(className, name, label, action) {
  const button = make("button", className, icon(name));
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.onclick = action;
  return button;
}

async function ask(path, body, method = "POST") {
  const options = body && { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  const answer = await fetch(path, options);
  if (answer.status === 401 && path !== "/api/login") { showLogin(); throw new Error("Enter the token again"); }
  if (!answer.ok) throw new Error(await answer.text());
  return answer.headers.get("content-type")?.includes("json") ? answer.json() : null;
}

function upload(path, file, onProgress) {
  return new Promise((done, fail) => {
    const request = new XMLHttpRequest();
    request.open("POST", `${path}?${new URLSearchParams({ name: file.name || "file" })}`);
    request.upload.onprogress = event => { if (event.lengthComputable) onProgress(event.loaded / event.total); };
    request.onload = () => {
      if (request.status === 200) return done(JSON.parse(request.responseText));
      if (request.status === 401) showLogin();
      fail(new Error(request.status === 401 ? "Enter the token again" : request.responseText));
    };
    request.onerror = () => fail(new Error("The connection broke off"));
    request.send(file);
  });
}

function sizeText(size) {
  if (size < 1024) return `${size} bytes`;
  return size < 1048576 ? `${Math.round(size / 1024)} KB` : `${(size / 1048576).toFixed(1)} MB`;
}

const personOf = name => name.split("/")[0];

function colorOf(name) {
  const person = personOf(name);
  if (person === EVERYBODY) return "var(--soft)";
  if (!colors.has(person)) colors.set(person, freeColor(person));
  return `var(--p${colors.get(person) + 1})`;
}

const messageOf = (id, among = messages) => {
  let low = 0, high = among.length;
  while (low < high) {
    const middle = low + high >> 1;
    if (among[middle].id < id) low = middle + 1; else high = middle;
  }
  return among[low]?.id === id ? among[low] : undefined;
};

function freeColor(person) {
  let sum = 2166136261;
  for (const letter of person) sum = Math.imul(sum ^ letter.codePointAt(0), 16777619) >>> 0;
  const wanted = ((sum ^ sum >>> 15) >>> 8) % PEOPLE_COLORS, taken = new Set(colors.values());
  const steps = Array.from({ length: PEOPLE_COLORS }, (_, step) => (wanted + step) % PEOPLE_COLORS);
  return steps.find(color => !taken.has(color)) ?? wanted;
}

function colored(node, name) {
  node.style.setProperty("--person", colorOf(name));
  return node;
}

function face(name) {
  const node = name.includes("/") ? make("span", "face bot", icon("bot")) : make("span", "face", name[0].toUpperCase());
  node.setAttribute("aria-hidden", "true");
  return colored(node, name);
}

const nameOf = name => make("span", "who", name);

function quoteOf(message) {
  const old = messageOf(message.reply_to);
  const button = make("button", "quote", ...old ? [face(old.from), nameOf(old.from), make("span", "said", ...briefOf(old))] : [`Answers #${message.reply_to}`]);
  if (!old) button.dataset.missing = message.id;
  button.onclick = () => jump(message.reply_to).catch(complain);
  return button;
}

function completeQuotes() {
  for (const button of $("thread").querySelectorAll("[data-missing]")) {
    const message = messageOf(Number(button.dataset.missing));
    if (messageOf(message.reply_to)) button.replaceWith(quoteOf(message));
  }
}

function isKnown(name) {
  const known = present.flatMap(agent => [agent.name, ...agent.name.split("/")]);
  return [...known, me, EVERYBODY].some(other => other.toLowerCase() === name.toLowerCase());
}

function phrase(text, detail = "full") {
  const parts = [], isExact = detail === "exact", pattern = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|(https?:\/\/[^\s<>"'`]*[^\s<>"'`.,;:!?)\]])|(?<![\w./-])@([\w./-]*[\w-])/g;
  let from = 0;
  for (const match of text.matchAll(pattern)) {
    const [whole, code, bold, address, name] = match;
    let node = whole;
    if (code) node = make("code", "", isExact ? whole : code);
    else if (bold) node = isExact ? make("span", "", "**", ...phrase(bold, detail), "**") : make("strong", "", ...phrase(bold, detail));
    else if (address && detail === "full") {
      node = make("a", "", address);
      node.href = address;
      node.target = "_blank";
      node.rel = "noopener noreferrer";
    } else if (name && isKnown(name)) node = make("span", "at", whole);
    parts.push(text.slice(from, match.index), node);
    from = match.index + whole.length;
  }
  return [...parts, text.slice(from)].filter(part => part !== "");
}

async function toClipboard(text) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text).then(() => true, () => false);
  const field = make("textarea"), last = document.activeElement, selection = getSelection();
  const ranges = Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index));
  field.value = text;
  field.className = "unseen";
  document.body.append(field);
  field.select();
  const isDone = document.execCommand("copy");
  field.remove();
  last?.focus({ preventScroll: true });
  if (ranges.length) {
    selection.removeAllRanges();
    ranges.forEach(range => selection.addRange(range));
  }
  return isDone;
}

function block(text, language) {
  let timer;
  const copy = iconButton("", "copy", "Copy", async () => {
    const isDone = await toClipboard(text);
    clearTimeout(timer);
    copy.className = "";
    void copy.offsetWidth;
    show(isDone ? "done" : "undone", isDone ? "done" : "close", isDone ? "Copied" : "Not copied");
    timer = setTimeout(() => show("back", "copy", "Copy"), 1600);
  });
  const show = (state, picture, label) => {
    copy.className = state;
    copy.title = label;
    copy.setAttribute("aria-label", label);
    copy.replaceChildren(icon(picture));
  };
  return make("div", "block", make("div", "", make("span", "", language), copy), make("pre", "", make("code", "", text)));
}

function tableOf(lines) {
  const cells = lines.map(line => line.trim().slice(1, -1).split("|").map(cell => cell.trim()));
  const isRule = row => row.every(cell => /^:?-+:?$/.test(cell));
  const rule = cells.find(isRule) ?? [], hasHead = cells.length > 1 && isRule(cells[1]);
  const table = make("table", "", ...cells.filter(row => !isRule(row)).map((row, index) => make("tr", "", ...row.map((cell, column) => {
    const node = make(hasHead && index === 0 ? "th" : "td", "", ...phrase(cell));
    if (/^-+:$/.test(rule[column])) node.className = "right";
    return node;
  }))));
  return make("div", "table", table);
}

function proseOf(text) {
  const nodes = [];
  let plain = [], table = [];
  const flush = () => {
    if (plain.length) nodes.push(make("p", "", ...phrase(plain.join("\n"))));
    if (table.length > 1) nodes.push(tableOf(table));
    else if (table.length) nodes.push(make("p", "", ...phrase(table[0])));
    plain = [];
    table = [];
  };
  for (const line of text.split("\n")) {
    const item = line.match(/^(\s*)([-*•]|\d{1,3}[.)])\s+(.+)/), title = line.match(/^#{1,4}\s+(.+)/), isRow = /^\s*\|.*\|\s*$/.test(line);
    if (table.length && !isRow || plain.length && isRow) flush();
    if (isRow) table.push(line);
    else if (!line.trim()) flush();
    else if (item) {
      flush();
      const node = make("div", "item", make("span", "", /\d/.test(item[2]) ? item[2] : "•"), make("span", "", ...phrase(item[3])));
      node.style.setProperty("--deep", Math.min(4, item[1].length >> 1));
      nodes.push(node);
    } else if (title) {
      flush();
      nodes.push(make("div", "title", ...phrase(title[1])));
    } else plain.push(line);
  }
  flush();
  return nodes;
}

const turnsCode = line => line.split("```").length % 2 === 0;

function fill(node, text, depth = 0) {
  let run = [], isQuote = false, isCode = false;
  const flush = () => {
    if (run.length && isQuote) {
      const quote = make("blockquote");
      fill(quote, run.join("\n"), depth + 1);
      node.append(quote);
    } else if (run.length) fillPlain(node, run.join("\n"));
    run = [];
  };
  for (const line of text.split("\n")) {
    const mark = !isCode && depth < DEEPEST_QUOTE && line.match(QUOTE_MARK);
    if (!!mark !== isQuote) { flush(); isQuote = !!mark; }
    if (!mark && turnsCode(line)) isCode = !isCode;
    run.push(mark ? line.slice(mark[0].length) : line);
  }
  flush();
}

function fillPlain(node, text) {
  const parts = text.split(/```([^\n`]*)\n([\s\S]*?)```/);
  for (let at = 0; at < parts.length; at += 3) {
    node.append(...proseOf(parts[at]));
    if (at + 2 < parts.length) node.append(block(parts[at + 2].replace(/\n$/, ""), parts[at + 1].trim() || "code"));
  }
}

function traceOf(text) {
  let isCode = false;
  return text.split("\n").flatMap((line, index) => {
    const isQuote = !isCode && QUOTE_MARK.test(line), turns = !isQuote && turnsCode(line), start = index ? ["\n"] : [];
    const parts = isCode || turns ? [make("code", "", line)] : isQuote ? [make("span", "cited", ...phrase(line, "exact"))] : phrase(line, "exact");
    if (turns) isCode = !isCode;
    return [...start, ...parts];
  });
}

const addressOf = image => "/images/" + image.id;

function briefOf(message) {
  const start = message.text.slice(0, 2000), own = start.replace(/^\s*>.*$/gm, "").trim();
  const parts = (own || start.replace(/^\s*(?:> ?)+/gm, "")).slice(0, 600).split(/```[^\n`]*\n([\s\S]*?)(?:```|$)/);
  const nodes = parts.flatMap((part, index) => {
    if (index % 2) return [" ", make("code", "", part.trim().replace(/\s+/g, " ")), " "];
    const lines = part.split("\n").filter(line => !/^\s*\|[\s|:-]+\|\s*$/.test(line));
    return phrase(lines.map(line => line.replace(/^\s*(?:#{1,4}|[-*•])\s+/, "").replace(/^\s*\||\|\s*$/g, "").replace(/\s*\|\s*/g, ", ").trim()).join(" "), "brief");
  });
  return message.text ? nodes : [message.files?.length ? message.files[0].name : message.images?.length ? "Image" : ""];
}

function plainOf(text) {
  return text.replace(/```[^\n`]*(?:\n|$)/g, " ").replace(/`([^`\n]+)`/g, "$1").replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/^\s*(?:> ?)+/gm, "").replace(/^\s*#{1,4}\s+/gm, "").replace(/\s+/g, " ");
}

function draw(message) {
  const card = make("article", message.kind === "person" && message.from === me ? "own" : "");
  card.id = "m" + message.id;
  if (message.reply_to) card.append(quoteOf(message));
  const words = make("div", "words");
  fill(words, message.text);
  const content = make("div", "content");
  if (words.childNodes.length) content.append(words);
  if (message.images?.length) content.append(picturesOf(message));
  if (message.files?.length) content.append(papersOf(message));
  const last = words.lastElementChild;
  (last?.matches("p") && !message.images?.length && !message.files?.length ? last : content).append(factsOf(message));
  card.append(content);
  return card;
}

function picturesOf(message) {
  return make("div", "pictures", ...message.images.map((image, index) => {
    const picture = make("img");
    picture.src = addressOf(image);
    picture.width = image.width;
    picture.height = image.height;
    picture.alt = image.name;
    const button = make("button", "picture", picture);
    button.title = "Enlarge " + image.name;
    button.onclick = () => view(message.images, index, message.from);
    return button;
  }));
}

function papersOf(message) {
  return make("div", "papers", ...message.files.map(file => {
    const link = make("a", "paper", icon("paper"), make("span", "", make("b", "", file.name), make("small", "", sizeText(file.size))), icon("save"));
    link.href = "/files/" + file.id;
    link.download = file.name;
    link.title = "Download " + file.name;
    return link;
  }));
}

function factsOf(message) {
  const time = new Date(message.at);
  const clock = make("time", "", time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
  clock.dateTime = time.toISOString();
  clock.title = time.toLocaleString();
  return make("span", "facts", iconButton("answer", "answer", "Answer", () => startAnswer(message)),
    ...Object.keys(VERDICTS).map(verdict => verdictOf(message, verdict)), "#" + message.id, clock);
}

function verdictOf(message, verdict) {
  const people = Object.keys(message.verdicts ?? {}).filter(person => message.verdicts[person] === verdict);
  const className = `verdict ${verdict === "like" ? "yes" : "no"}${people.length ? " given" : ""}`;
  const count = people.length > 1 ? people.length : people[0] !== me && people[0] || "";
  const names = people.length ? `${verdict === "like" ? "Liked" : "Disliked"} by ${people.join(", ")}` : "";
  if (message.from === me) {
    if (!people.length) return "";
    const shown = make("span", className, icon(verdict), count);
    shown.title = names;
    return shown;
  }
  const button = iconButton(className, verdict, names || VERDICTS[verdict], () => giveVerdict(message, verdict));
  button.append(count);
  button.dataset.verdict = verdict;
  button.setAttribute("aria-pressed", people.includes(me));
  return button;
}

async function giveVerdict(message, wanted) {
  const verdict = message.verdicts?.[me] === wanted ? "withdrawn" : wanted;
  try {
    await ask("/api/verdicts", { message: message.id, verdict });
    judge({ from: me, reply_to: message.id, verdict });
  } catch (problem) {
    complain("Not sent: " + problem.message);
  }
}

function judge({ from, reply_to: id, verdict }, among = messages) {
  const message = messageOf(id, among);
  if (!message) return;
  message.verdicts = { ...message.verdicts, [from]: verdict };
  if (verdict === "withdrawn") delete message.verdicts[from];
  const old = $("m" + id)?.querySelector(".facts");
  if (!old) return;
  const focused = old.contains(document.activeElement) && document.activeElement.dataset.verdict;
  const facts = factsOf(message);
  old.replaceWith(facts);
  if (focused) facts.querySelector(`[data-verdict=${focused}]`)?.focus({ preventScroll: true });
}

function continues(message, last) {
  return last.from === message.from && last.kind === message.kind && last.channel === message.channel && message.at - last.at <= TOGETHER;
}

function dayOf(at) {
  const day = new Date(at), today = new Date(), yesterday = new Date(Date.now() - 24 * 3600 * 1000);
  if (day.toDateString() === today.toDateString()) return "Today";
  if (day.toDateString() === yesterday.toDateString()) return "Yesterday";
  return day.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
}

function place(message, last, target) {
  const day = dayOf(message.at), parts = [], card = draw(message);
  if (day !== last?.day) parts.push(make("div", "day", day));
  if (message.id === firstNew) parts.push(make("div", "fresh-line", "New"));
  let stack = last?.stack;
  if (parts.length || !continues(message, last.message)) {
    const head = make("div", "head", nameOf(message.from));
    if (channel === null) {
      const where = make("button", "place", icon("channel"), message.channel);
      where.title = "Open " + message.channel;
      where.onclick = () => choose(message.channel).catch(complain);
      head.append(where);
    }
    stack = make("div", "stack", face(message.from));
    parts.push(make("section", personOf(message.from) === me ? "group ours" : "group", head, stack));
  }
  stack.append(card);
  target.append(...parts);
  return { message, stack, day, card };
}

function placeAll(entries, last) {
  const run = document.createDocumentFragment();
  for (const message of entries) last = place(message, last, run);
  return { run, last };
}

function olderButton() {
  const button = make("button", "", "Show older messages");
  button.id = "older";
  button.onclick = () => loadOlder().catch(complain);
  return button;
}

function drawAll() {
  const { run, last } = placeAll(messages, null);
  tail = last;
  $("thread").replaceChildren(...hasOlder ? [olderButton()] : [], run);
  if (!messages.length) $("thread").append(make("p", "empty", unmade.has(channel) ? `Write the first message to create #${channel}` : "No messages yet. Write the first one, or connect an agent."));
}

function prepend(older) {
  const thread = $("thread"), stack = $("m" + messages[0].id).parentElement, group = stack.parentElement;
  const count = stack.querySelectorAll("article").length;
  while (thread.firstElementChild !== group) thread.firstElementChild.remove();
  group.remove();
  const first = messages.slice(0, count), isWhole = count === messages.length;
  messages = [...older, ...messages];
  const { run, last } = placeAll([...older, ...first], null);
  if (isWhole) tail = last;
  thread.prepend(...hasOlder ? [olderButton()] : [], run);
  completeQuotes();
}

function append(newer) {
  messages.push(...newer);
  const { run, last } = placeAll(newer, tail);
  tail = last;
  $("thread").append(run);
  completeQuotes();
}

const leftBelow = () => $("list").scrollHeight - $("list").clientHeight - $("list").scrollTop;

function drawEnd() {
  const button = $("end"), needed = !follows && (hasNewer || waiting > 0 || leftBelow() > FAR);
  if (!needed && document.activeElement === button) $("list").focus({ preventScroll: true });
  button.hidden = !needed;
  button.classList.toggle("counts", waiting > 0);
  button.firstElementChild.textContent = waiting ? `${waiting} new` : "";
  button.setAttribute("aria-label", waiting ? `${waiting} new, go to the end` : "Go to the end");
  button.title = "Go to the end";
}

const sizeOfList = () => `${$("list").scrollHeight} ${$("list").clientHeight} ${$("list").clientWidth}`;

function stay() {
  if (follows) $("list").scrollTop = $("list").scrollHeight;
  lastSize = sizeOfList();
  lastTop = $("list").scrollTop;
  main.style.setProperty("--bar", $("list").offsetWidth - $("list").clientWidth + "px");
  drawEnd();
}

function goToEnd(behavior) {
  if (hasNewer) return load().catch(complain);
  const list = $("list");
  follows = true;
  waiting = 0;
  if (behavior === "smooth" && !isCalm.matches) {
    if (leftBelow() > list.clientHeight) list.scrollTop = list.scrollHeight - 2 * list.clientHeight;
    list.scrollTo({ top: list.scrollHeight, behavior });
  } else list.scrollTop = list.scrollHeight;
  lastTop = list.scrollTop;
  lastSize = sizeOfList();
  drawEnd();
}

function onScroll() {
  if (sizeOfList() !== lastSize) return stay();
  const top = $("list").scrollTop;
  if (leftBelow() <= AT_END && !hasNewer) {
    follows = true;
    waiting = 0;
  } else if (top < lastTop) follows = false;
  lastTop = top;
  if (top < NEAR_EDGE && hasOlder && !follows) loadOlder().catch(complain);
  if (leftBelow() < NEAR_EDGE && hasNewer) loadNewer().catch(complain);
  drawEnd();
}

async function jump(id) {
  if (!$("m" + id)) await loadAround(id);
  const card = $("m" + id);
  if (!card) return;
  follows = false;
  stay();
  card.scrollIntoView({ block: "center" });
  onScroll();
  card.classList.add("shown");
  setTimeout(() => card.classList.remove("shown"), 1800);
}

function openSearch(scope) {
  seeksAll = scope === "everywhere" || channel === null;
  closePanel();
  $("search").hidden = false;
  $("find").setAttribute("aria-expanded", true);
  $("wanted").focus();
  $("wanted").select();
  seek().catch(failSeek);
}

function openNaming() {
  $("naming").hidden = false;
  $("create").setAttribute("aria-expanded", true);
  $("newname").value = "";
  misname("");
  $("newname").focus();
  $("naming").scrollIntoView({ block: "nearest", inline: "nearest" });
}

function closeNaming() {
  $("naming").hidden = true;
  misname("");
  $("create").setAttribute("aria-expanded", false);
}

function closeSearch() {
  $("search").hidden = true;
  $("find").setAttribute("aria-expanded", false);
}

function failSeek(problem) {
  $("results").replaceChildren();
  $("tally").textContent = "Search failed: " + problem.message;
}

async function seek() {
  clearTimeout(seekTimer);
  const turn = ++seeking, text = $("wanted").value.trim(), scope = seeksAll ? null : channel;
  $("here").hidden = channel === null;
  $("here").textContent = "#" + channel;
  $("here").setAttribute("aria-pressed", !seeksAll);
  $("anywhere").setAttribute("aria-pressed", seeksAll);
  const query = new URLSearchParams({ limit: MOST_RESULTS, search: text });
  if (scope !== null) query.set("channel", scope);
  const found = text ? await ask("/api/messages?" + query) : [];
  if (turn !== seeking) return;
  const where = scope === null ? "all channels" : "#" + scope;
  $("tally").textContent = !text ? `Searches in ${where}` : !found.length ? `Nothing found in ${where}`
    : found.length === MOST_RESULTS ? `The newest ${MOST_RESULTS} in ${where}. Add a word to find older ones`
    : `${found.length} found in ${where}`;
  $("results").replaceChildren(...found.reverse().map(message => make("li", "", resultOf(message, text))));
}

function resultOf(message, wanted) {
  const words = wanted.split(/\s+/).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`(${words.join("|")})`, "giu");
  const text = [plainOf(message.text), ...[...message.images ?? [], ...message.files ?? []].map(file => `[${file.name}]`)].join(" ").trim();
  const first = Math.max(0, text.search(pattern)), start = first > SHOWN_BEFORE ? text.lastIndexOf(" ", first - SHOWN_BEFORE) + 1 : 0;
  const parts = text.slice(start, start + SHOWN_TEXT).split(pattern).map((part, index) => index % 2 ? make("mark", "", part) : part);
  const time = new Date(message.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  const button = colored(make("button", "result", face(message.from),
    make("div", "", nameOf(message.from), make("small", "", "#" + message.channel), make("small", "", time)),
    make("p", "", start ? "… " : "", ...parts)), message.from);
  button.onclick = () => visit(message).catch(complain);
  return button;
}

async function visit(message) {
  closeSearch();
  if (channel !== null && channel !== message.channel) await choose(message.channel);
  $("list").focus({ preventScroll: true });
  await jump(message.id);
}

function stepResults(event) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (event.key === "Escape") { event.preventDefault(); closeSearch(); $("find").focus(); }
  if (!step || event.isComposing) return;
  event.preventDefault();
  const all = [$("wanted"), ...$("results").querySelectorAll("button")];
  all[Math.max(0, Math.min(all.length - 1, all.indexOf(document.activeElement) + step))].focus();
}

function misname(problem) {
  const bubble = $("misnamed"), header = bubble.parentElement.getBoundingClientRect();
  bubble.textContent = problem;
  $("newname").setAttribute("aria-invalid", problem !== "");
  const left = $("naming").querySelector("label").getBoundingClientRect().left - header.left;
  bubble.style.left = Math.max(8, Math.min(left, header.width - bubble.offsetWidth - 8)) + "px";
}

function problemOf(name) {
  if (!name) return "Enter a name";
  if (name.length > LONGEST_NAME) return `At most ${LONGEST_NAME} characters, this has ${name.length}`;
  const wrong = name.match(/[^A-Za-z0-9._-]/u)?.[0];
  if (wrong) return `${wrong.trim() ? `"${wrong}"` : "A space"} is not allowed. Use letters a to z, digits, - _ and .`;
  return "";
}

async function createChannel() {
  const name = $("newname").value.trim().replace(/^#+/, ""), problem = problemOf(name);
  misname(problem);
  if (problem) return;
  if (!channels.some(entry => entry.name === name)) unmade.add(name);
  closeNaming();
  await choose(name);
  $("draft").focus();
}

function openMenu(entries, left, top, bottom = top) {
  const menu = $("options");
  closeMenu();
  menuFrom = document.activeElement;
  delete menu.dataset.channel;
  menu.replaceChildren(...entries.filter(Boolean).map(([picture, label, action, className = "", count = 0]) => {
    const button = make("button", className, icon(picture), make("span", "", label), ...newCount(count));
    button.setAttribute("role", "menuitem");
    button.onclick = () => { leaveMenu(); action(); };
    return button;
  }));
  menu.showPopover();
  menu.style.left = Math.max(8, Math.min(left, innerWidth - menu.offsetWidth - 8)) + "px";
  menu.style.top = Math.max(8, bottom + menu.offsetHeight + 8 > innerHeight ? top - menu.offsetHeight : bottom) + "px";
  const first = menu.querySelector(".chosen") ?? menu.firstElementChild;
  first.focus({ preventScroll: true });
  first.scrollIntoView({ block: "nearest" });
}

function closeMenu() {
  if ($("options").matches(":popover-open")) $("options").hidePopover();
}

function leaveMenu() {
  closeMenu();
  if (menuFrom?.isConnected) menuFrom.focus({ preventScroll: true });
}

function stepMenu(event) {
  const all = [...$("options").children], at = all.indexOf(document.activeElement);
  const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
  if (event.key === "Escape" || event.key === "Tab") leaveMenu();
  else if (next === undefined) return;
  else all[(next + all.length) % all.length].focus();
  event.preventDefault();
  event.stopPropagation();
}

function offer(button, name) {
  const at = button.getBoundingClientRect();
  openMenu(optionsOf(name), at.left, at.top - 4, at.bottom + 4);
  $("options").dataset.channel = name;
}

function optionsOf(name) {
  return [
    name !== channel && ["channel", "Open", () => choose(name).catch(complain)],
    ["find", "Search in #" + name, async () => { if (name !== channel) await choose(name); openSearch("here"); }],
    !unmade.has(name) && ["bin", "Delete channel", () => confirmRemoval(name), "bad"],
  ];
}

function tell(text) {
  clearTimeout(noticeTimer);
  $("notice").firstElementChild.textContent = text;
  $("notice").hidden = false;
}

async function copyAll(text, what) {
  tell(await toClipboard(text) ? what + " copied" : "The browser did not allow copying");
  noticeTimer = setTimeout(() => { $("notice").hidden = true; }, 1600);
}

function save(address, name) {
  const link = make("a");
  link.href = address;
  link.download = name;
  link.click();
}

function mention(name) {
  const draft = $("draft"), before = draft.value.slice(0, draft.selectionStart);
  draft.setRangeText(`${before && !/\s$/.test(before) ? " " : ""}@${name} `, draft.selectionStart, draft.selectionEnd, "end");
  closePanel();
  closeSearch();
  draft.focus();
  traceDraft();
}

const messageAt = node => messageOf(Number((node.closest ? node : node.parentElement)?.closest("article")?.id.slice(1)));

function selectedText(selection) {
  if (selection.isCollapsed || !$("inside").contains(selection.anchorNode)) return "";
  return selection.toString().replace(/^(•|\d{1,3}[.)])\n+/gm, (_, sign) => (sign === "•" ? "-" : sign) + " ").replace(/\n{3,}/g, "\n\n").trim();
}

function quote(message, text) {
  const draft = $("draft"), before = draft.value.trimEnd();
  startAnswer(message);
  draft.value = `${before}${before && "\n\n"}${text.split("\n").map(line => `> ${line}`.trimEnd()).join("\n")}\n\n`;
  draft.setSelectionRange(draft.value.length, draft.value.length);
  traceDraft();
  draft.scrollTop = draft.scrollHeight;
}

function menuFor(target) {
  const selection = getSelection(), chosenText = selectedText(selection);
  const quoted = chosenText && messageAt(selection.getRangeAt(0).startContainer);
  const message = messageAt(target), mine = message?.verdicts?.[me];
  const paper = target.closest(".paper"), link = !paper && target.closest("a"), picture = target.closest(".picture"), code = target.closest(".block")?.querySelector("pre");
  const image = picture && message?.images[[...picture.parentElement.children].indexOf(picture)];
  const agent = target.closest(".agent, .owner")?.dataset.name;
  const place = target.closest(".stop .channel")?.dataset.name;
  if (place) return optionsOf(place);
  if (agent) return [["answer", "Write to @" + agent, () => mention(agent)]];
  return [
    quoted && ["quote", "Quote selection", () => quote(quoted, chosenText)],
    chosenText && ["copy", "Copy selection", () => copyAll(chosenText, "Selection")],
    link && ["next", "Open link", () => open(link.href, "_blank", "noopener")],
    link && ["copy", "Copy link", () => copyAll(link.href, "Link")],
    image && ["image", "Open image", () => picture.click()],
    image && ["save", "Save image", () => save(addressOf(image), image.name)],
    paper && ["save", "Save file", () => paper.click()],
    code && ["copy", "Copy code", () => copyAll(code.textContent, "Code")],
    message && ["answer", "Answer", () => startAnswer(message)],
    message && message.from !== me && ["like", mine === "like" ? "Take back the like" : "Like", () => giveVerdict(message, "like")],
    message && message.from !== me && ["dislike", mine === "dislike" ? "Take back the dislike" : "Dislike", () => giveVerdict(message, "dislike")],
    message?.text && ["copy", "Copy message", () => copyAll(message.text, "Message")],
    message && personOf(message.from) !== me && ["bot", "Write to @" + message.from, () => mention(message.from)],
    !message && ["find", channel === null ? "Search everywhere" : "Search in #" + channel, () => openSearch("here")],
    !message && channel !== null && ["all", "Search everywhere", () => openSearch("everywhere")],
    !message && ["plus", "New channel", openNaming],
    !message && leftBelow() > FAR && ["down", "Go to the end", () => goToEnd("smooth")],
  ];
}

function drawLoss() {
  const name = $("removal").dataset.channel, count = channels.find(entry => entry.name === name)?.messages ?? 0;
  $("removed").textContent = `Delete #${name}?`;
  $("loss").textContent = `${count === 1 ? "1 message goes" : `${count} messages go`} with it, for everybody. This cannot be undone here.`;
}

function confirmRemoval(name) {
  closeMenu();
  $("removal").dataset.channel = name;
  $("unremoved").textContent = "";
  drawLoss();
  $("removal").showModal();
  $("keep").focus();
}

async function removeChannel() {
  const name = $("removal").dataset.channel;
  removing = name;
  $("remove").disabled = true;
  $("unremoved").textContent = "";
  try {
    await ask(`/api/channels/${encodeURIComponent(name)}`, {}, "DELETE");
    await lose(name, me);
  } catch (problem) {
    $("unremoved").textContent = "Not deleted: " + problem.message;
  } finally {
    removing = null;
    $("remove").disabled = false;
  }
}

async function lose(name, by) {
  const isOwn = removing === name, wasOpen = channel === name;
  unseen.delete(name);
  unmade.delete(name);
  if (answered?.channel === name) stopAnswer();
  if ($("removal").open && $("removal").dataset.channel === name) $("removal").close();
  if ($("options").dataset.channel === name) closeMenu();
  if (wasOpen || isOwn && channel !== null) {
    await choose(null);
    $("list").focus({ preventScroll: true });
  } else {
    if (channel === null) await forget(name);
    await refresh();
  }
  if (wasOpen && !isOwn) tell(`${by ?? "Somebody"} deleted #${name} and its messages`);
}

async function forget(name) {
  const list = $("list"), edge = list.getBoundingClientRect().top;
  const left = messages.filter(message => message.channel !== name);
  if (!left.length) return load();
  const kept = left.find(message => $("m" + message.id)?.getBoundingClientRect().bottom > edge);
  const top = kept && $("m" + kept.id).getBoundingClientRect().top;
  messages = left;
  if (firstNew !== null && !hasNewer) {
    firstNew = messages.find(message => message.id >= firstNew)?.id ?? null;
    waiting = firstNew === null ? 0 : Math.min(waiting, messages.filter(message => message.id >= firstNew).length);
  }
  drawAll();
  if (!follows && kept) list.scrollTop += $("m" + kept.id).getBoundingClientRect().top - top;
  stay();
}

const newCount = count => count ? [make("span", "new", `${count} new`)] : [];

function channelButton(name, label) {
  const button = make("button", unmade.has(name) ? "channel unmade" : "channel", make("span", "", label));
  const count = unseen.get(name)?.count;
  button.append(...newCount(count));
  button.setAttribute("aria-current", name === channel);
  button.dataset.name = name ?? "";
  button.onclick = () => choose(name).catch(complain);
  return button;
}

const channelNames = () => [...channels.map(entry => entry.name), ...unmade];

function targetChannel() {
  const names = channelNames();
  return [lastTarget, FIRST_CHANNEL].find(name => names.includes(name)) ?? names[0] ?? FIRST_CHANNEL;
}

function stopsOf(names, current, action) {
  return names.map(name => {
    const isChosen = name === current;
    return [isChosen ? "chosen" : "stop", name, () => action(name), isChosen ? "stop chosen" : "stop", unseen.get(name)?.count];
  });
}

function offerBelow(button, entries) {
  const at = button.getBoundingClientRect();
  openMenu(entries, at.left, at.top - 8, at.bottom + 8);
}

function offerTargets() {
  const names = channelNames(), current = targetChannel();
  offerBelow($("where"), stopsOf(names.length ? names : [current], current, name => { lastTarget = name; drawChannels(); $("draft").focus(); }));
}

function offerChannels() {
  offerBelow($("current"), [
    ...stopsOf(channelNames(), channel, name => choose(name).catch(complain)),
    ["all", "All channels", () => choose(null).catch(complain), channel === null ? "chosen" : ""],
    ["plus", "New channel", openNaming],
  ]);
}

function drawCurrent() {
  const [name, count] = $("current").querySelectorAll("span"), sum = [...unseen.values()].reduce((total, entry) => total + entry.count, 0);
  $("current").querySelector("use").setAttribute("href", channel === null ? "#i-all" : "#i-chosen");
  name.textContent = channel ?? "All channels";
  count.textContent = sum ? `${sum} new` : "";
  count.hidden = !sum;
}

function drawChannels() {
  const names = channelNames(), focused = document.activeElement.closest("#line .channel")?.dataset.name;
  $("channels").replaceChildren(...names.map(name => make("li", unseen.has(name) ? "stop fresh" : "stop", channelButton(name, name))));
  $("everything").replaceChildren(channelButton(null, "All channels"));
  if (focused !== undefined) [...$("line").querySelectorAll("button.channel")].find(button => button.dataset.name === focused)?.focus({ preventScroll: true });
  $("more").hidden = channel === null || unmade.has(channel);
  $("where").querySelector("span").textContent = targetChannel();
  drawCurrent();
  if ($("removal").open) drawLoss();
}

function drawAgent(agent) {
  const isNear = Date.now() - agent.last_seen < NEAR, state = stateOf(agent);
  const node = make("li", agent.is_waiting ? "agent waits" : isNear ? "agent" : "agent away", face(agent.name), make("span", "", agent.name.split("/")[1] ?? agent.name), make("small", "", state));
  node.dataset.name = agent.name;
  node.title = `${agent.name}, ${state}`;
  return node;
}

function drawTeam(person, agents) {
  const owner = make("div", "owner", face(person), make("span", "", person));
  owner.dataset.name = person;
  owner.title = person;
  return colored(make("li", person === me ? "team mine" : "team", owner, make("ul", "", ...agents.map(drawAgent))), person);
}

function drawPeople() {
  const agents = [...present].sort((a, b) => b.is_waiting - a.is_waiting || b.last_seen - a.last_seen);
  const people = [...new Set(agents.map(agent => personOf(agent.name)))].sort((a, b) => (b === me) - (a === me));
  $("present").replaceChildren(...people.map(person => drawTeam(person, agents.filter(agent => personOf(agent.name) === person))));
  if (!people.length) $("present").append(make("li", "nobody", "No agents yet"));
}

function takeState(state) {
  channels = state.channels;
  channels.forEach(entry => unmade.delete(entry.name));
  present = state.present;
  [...new Set([me, ...present.map(agent => personOf(agent.name))])].sort().forEach(colorOf);
}

async function refresh() {
  takeState(await ask("/api/state"));
  drawChannels();
  drawPeople();
  traceDraft();
}

function stateOf(agent) {
  const minutes = Math.round((Date.now() - agent.last_seen) / 60000);
  if (agent.is_waiting) return "waiting";
  if (!agent.last_seen) return "asleep";
  return minutes < 1 ? "active now" : minutes < 120 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
}

async function fetchMessages(part) {
  const query = new URLSearchParams({ limit: PAGE_SIZE, ...part, ...channel === null ? {} : { channel } }), meanwhile = [];
  arrivals.add(meanwhile);
  try {
    const found = await ask("/api/messages?" + query);
    meanwhile.filter(entry => entry.verdict).forEach(entry => judge(entry, found));
    return { found, meanwhile };
  } finally {
    arrivals.delete(meanwhile);
  }
}

function laterOf({ found, meanwhile }) {
  const last = found.at(-1)?.id ?? 0;
  return meanwhile.filter(message => !message.verdict && message.id > last && (channel === null || message.channel === channel));
}

function hintedPart() {
  const draft = $("draft");
  if (draft.selectionStart !== draft.selectionEnd) return null;
  return draft.value.slice(0, draft.selectionStart).match(/(?:^|[^\w.\/-])@([\w.\/-]*)$/)?.[1] ?? null;
}

function showHints() {
  const part = hintedPart()?.toLowerCase();
  const people = [...new Set(present.map(agent => personOf(agent.name)))];
  const all = [
    ...present.map(agent => ({ name: agent.name, about: stateOf(agent) })),
    ...people.map(person => ({ name: person, about: `all agents of ${person}` })),
    { name: EVERYBODY, about: "everybody" },
  ];
  hints = part === undefined ? [] : all.filter(hint => hint.name.toLowerCase().includes(part));
  chosen = 0;
  drawHints();
}

function drawHints() {
  $("hints").hidden = !hints.length;
  $("hints").replaceChildren(...hints.map((hint, index) => {
    const item = make("li", "", face(hint.name), make("span", "", "@" + hint.name), make("small", "", hint.about));
    item.id = "hint" + index;
    item.role = "option";
    item.setAttribute("aria-selected", index === chosen);
    item.onmousedown = event => { event.preventDefault(); takeHint(hint); };
    return item;
  }));
  if (hints.length) $("draft").setAttribute("aria-activedescendant", "hint" + chosen);
  else $("draft").removeAttribute("aria-activedescendant");
  $("hint" + chosen)?.scrollIntoView({ block: "nearest" });
}

function hideHints() {
  hints = [];
  drawHints();
}

function takeHint(hint) {
  const draft = $("draft"), end = draft.selectionStart;
  draft.setRangeText(`${hint.name} `, end - hintedPart().length, end, "end");
  traceDraft();
  hideHints();
}

function steersHints(key) {
  if (!hints.length) return false;
  if (key === "ArrowDown" || key === "ArrowUp") {
    chosen = (chosen + (key === "ArrowDown" ? 1 : hints.length - 1)) % hints.length;
    drawHints();
  } else if (key === "Enter" || key === "Tab") takeHint(hints[chosen]);
  else if (key === "Escape") hideHints();
  else return false;
  return true;
}

async function load() {
  const turn = ++loading, wanted = channel, newest = await fetchMessages({});
  if (turn !== loading) return;
  messages = [...newest.found, ...laterOf(newest)];
  hasOlder = newest.found.length === PAGE_SIZE;
  hasNewer = false;
  loaded = wanted;
  drawAll();
  goToEnd("instant");
}

async function loadAround(id) {
  const turn = ++loading, [before, after] = await Promise.all([fetchMessages({ before: id + 1 }), fetchMessages({ after: id })]);
  if (turn !== loading || before.found.at(-1)?.id !== id) return;
  hasOlder = before.found.length === PAGE_SIZE;
  hasNewer = after.found.length === PAGE_SIZE;
  messages = [...before.found, ...after.found, ...hasNewer ? [] : laterOf(after)];
  drawAll();
}

function loadOlder() {
  olderLoad ??= takeOlder().finally(() => { olderLoad = null; });
  return olderLoad;
}

async function takeOlder() {
  const turn = loading, { found } = await fetchMessages({ before: messages[0].id });
  if (turn !== loading) return;
  hasOlder = found.length === PAGE_SIZE;
  const list = $("list"), fromEnd = list.scrollHeight - list.scrollTop;
  prepend(found);
  list.scrollTop = list.scrollHeight - fromEnd;
  lastTop = list.scrollTop;
  lastSize = sizeOfList();
}

function loadNewer() {
  newerLoad ??= takeNewer().finally(() => { newerLoad = null; });
  return newerLoad;
}

async function takeNewer() {
  const turn = loading, newer = await fetchMessages({ after: messages.at(-1).id });
  if (turn !== loading) return;
  hasNewer = newer.found.length === PAGE_SIZE;
  append([...newer.found, ...hasNewer ? [] : laterOf(newer)]);
  stay();
}

async function choose(name) {
  loading++;
  closeSearch();
  closePanel();
  firstNew = unseen.get(name)?.first ?? null;
  channel = name;
  history.replaceState(null, "", name === null ? location.pathname : "#" + name);
  if (name === null) unseen.clear(); else unseen.delete(name);
  $("notice").hidden = true;
  stopAnswer();
  drawChannels();
  $("line").querySelector("[aria-current=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  await Promise.all([refresh(), load()]);
}

function startAnswer(message) {
  answered = message;
  $("answering").hidden = false;
  $("answering").querySelector("span").replaceChildren(nameOf(message.from), "  ", ...briefOf(message));
  $("where").hidden = true;
  $("draft").focus();
}

function stopAnswer() {
  answered = null;
  $("answering").hidden = true;
  $("where").hidden = channel !== null;
}

function receive(message) {
  arrivals.forEach(meanwhile => meanwhile.push(message));
  if (message.verdict) return judge(message);
  if (channel !== null && message.channel !== channel) {
    const old = unseen.get(message.channel);
    unseen.set(message.channel, { count: (old?.count ?? 0) + 1, first: old?.first ?? message.id });
    return;
  }
  if ((hasNewer || !follows) && waiting++ === 0) {
    $("thread").querySelector(".fresh-line")?.remove();
    firstNew = message.id;
  }
  if (hasNewer) return;
  $("thread").querySelector(".empty")?.remove();
  append([message]);
  tail.card.classList.add("arrives");
}

async function catchUp() {
  await refresh();
  if (loaded !== channel) {
    await load();
    $("failed").hidden = true;
  }
  const shown = new Set([...messages.map(message => message.channel), ...channel === null || unmade.has(channel) ? [] : [channel]]);
  for (const name of shown) if (!channels.some(entry => entry.name === name)) await lose(name);
}

function listen() {
  source?.close();
  if ($("inside").hidden) return;
  source = new EventSource(`/api/events?after=${newest}`);
  source.onopen = () => {
    clearTimeout(lostTimer);
    lostTimer = 0;
    $("link").replaceChildren();
    if (wasLost) catchUp().catch(complain);
    wasLost = false;
  };
  source.onerror = () => {
    wasLost = true;
    lostTimer ||= setTimeout(() => $("link").replaceChildren(icon("lost"), make("span", "", "Connecting again")), LOST_AFTER);
    if (source.readyState === EventSource.CLOSED) setTimeout(() => ask("/api/state").then(listen, () => setTimeout(listen, 5000)), 3000);
  };
  source.addEventListener("removed", event => {
    const { channel: name, by } = JSON.parse(event.data);
    lose(name, by).catch(() => {});
  });
  source.onmessage = event => {
    for (const message of JSON.parse(event.data)) {
      newest = Math.max(newest, message.id);
      if (!messageOf(message.id)) receive(message);
    }
    stay();
    refresh().catch(() => {});
  };
}

function wake() {
  const slept = Date.now() - hiddenAt;
  if (document.hidden) hiddenAt = Date.now();
  else if (source && !$("inside").hidden && (source.readyState !== EventSource.OPEN || slept > SLEPT)) {
    wasLost = true;
    listen();
  }
}

function showLogin() {
  source?.close();
  closePanel();
  $("inside").hidden = true;
  $("login").hidden = false;
  $("token").focus();
}

async function begin() {
  const answer = await fetch("/api/state");
  if (answer.status === 401) return showLogin();
  const state = await answer.json(), last = location.hash.slice(1);
  me = state.name;
  takeState(state);
  $("me").textContent = me;
  $("me").parentElement.querySelector(".face")?.remove();
  $("me").before(face(me));
  $("login").hidden = true;
  $("inside").hidden = false;
  newest = (await ask("/api/messages?limit=1")).at(-1)?.id ?? 0;
  await choose(state.channels.some(known => known.name === last) ? last : null);
  listen();
}

function glide() {
  $("inside").classList.add("glides");
  clearTimeout(glideTimer);
  glideTimer = setTimeout(() => $("inside").classList.remove("glides"), GLIDE);
}

function openPanel() {
  glide();
  $("inside").classList.add("roams");
  $("menu").setAttribute("aria-expanded", true);
  $("side").focus();
}

function closePanel() {
  if (!$("inside").classList.contains("roams")) return;
  glide();
  $("inside").classList.remove("roams");
  $("menu").setAttribute("aria-expanded", false);
  $("menu").focus();
}

function drawFold() {
  const isFolded = localStorage.getItem(FOLDED) !== null, label = isFolded ? "Expand the panel" : "Collapse the panel";
  $("inside").classList.toggle("folded", isFolded);
  $("fold").replaceChildren(icon(isFolded ? "next" : "back"));
  $("fold").title = label;
  $("fold").setAttribute("aria-label", label);
  $("fold").setAttribute("aria-expanded", !isFolded);
}

function complain(problem) {
  $("failed").textContent = typeof problem === "string" ? problem : problem.message;
  $("failed").hidden = false;
}

function traceDraft() {
  const text = $("draft").value;
  $("trace").replaceChildren(...traceOf(text), /(^|\n)$/.test(text) ? "\u200b" : "");
  followDraft();
}

function followDraft() {
  $("trace").scrollTop = $("draft").scrollTop;
}

async function addFiles(files) {
  $("failed").hidden = true;
  for (const file of files) {
    const isImage = IMAGE_TYPES.includes(file.type) && file.size <= LARGEST_IMAGE && pending.filter(other => other.isImage).length < MOST_IMAGES;
    if (file.size > LARGEST_FILE) { complain(`${file.name} is larger than ${sizeText(LARGEST_FILE)}`); continue; }
    if (!file.size) { complain(`${file.name} is empty or a folder`); continue; }
    if (!isImage && pending.filter(other => !other.isImage).length >= MOST_FILES) { complain(`A message has at most ${MOST_FILES} files`); break; }
    const entry = { file, name: file.name || (isImage ? "image" : "file"), isImage, url: isImage ? URL.createObjectURL(file) : "" };
    pending.push(entry);
    if (!isImage) continue;
    const picture = new Image();
    picture.src = entry.url;
    await picture.decode().catch(() => { entry.isImage = false; });
  }
  drawPending();
  $("draft").focus();
}

function dropPending(entry) {
  if (entry.url) URL.revokeObjectURL(entry.url);
  pending = pending.filter(other => other !== entry);
  drawPending();
}

function drawPending() {
  $("pending").hidden = !pending.length;
  $("pending").replaceChildren(...pending.map(entry => {
    let shown;
    if (entry.isImage) {
      shown = make("img");
      shown.src = entry.url;
      shown.alt = entry.name;
    } else shown = make("div", "kept", icon("paper"), make("span", "", make("b", "", entry.name), make("small", "", sizeText(entry.file.size))));
    shown.title = entry.name;
    entry.shown = shown;
    return make("li", "", shown, iconButton("", "close", "Remove " + entry.name, () => { if (!isSending) dropPending(entry); $("draft").focus(); }));
  }));
}

function showSent(entry, part) {
  if (entry.isImage) return;
  entry.shown.style.setProperty("--sent", part * 100 + "%");
  entry.shown.querySelector("small").textContent = part < 1 ? `${Math.floor(part * 100)} % of ${sizeText(entry.file.size)}` : sizeText(entry.file.size);
}

function view(images, index, from) {
  shownImages = images.map(image => ({ ...image, from }));
  showImage(index);
  $("viewer").showModal();
  $("close").focus();
}

function showImage(index) {
  shownImage = (index + shownImages.length) % shownImages.length;
  const image = shownImages[shownImage], picture = $("sheet").firstElementChild;
  $("sheet").classList.remove("actual");
  picture.src = addressOf(image);
  picture.alt = image.name;
  picture.width = image.width;
  picture.height = image.height;
  $("name").textContent = image.name;
  $("about").textContent = `${image.from}, ${image.width} × ${image.height}` + (shownImages.length > 1 ? `, ${shownImage + 1} of ${shownImages.length}` : "");
  $("back").hidden = $("next").hidden = shownImages.length < 2;
}

$("login").onsubmit = async event => {
  event.preventDefault();
  $("refused").textContent = "";
  try {
    await ask("/api/login", { token: $("token").value });
    $("token").value = "";
    await begin();
  } catch (problem) {
    $("refused").textContent = problem.message;
  }
};

$("write").onsubmit = async event => {
  event.preventDefault();
  const text = $("draft").value.trim();
  const destination = answered?.channel ?? channel ?? targetChannel();
  if (isSending || !text && !pending.length) return;
  $("failed").hidden = true;
  isSending = true;
  try {
    const images = [], files = [];
    for (const entry of pending) {
      entry.sent ??= await upload(entry.isImage ? "/images" : "/files", entry.file, part => showSent(entry, part));
      (entry.isImage ? images : files).push(entry.sent);
    }
    if (!hasNewer) {
      follows = true;
      waiting = 0;
    }
    await ask("/api/messages", { channel: destination, text, reply_to: answered?.id, images, files });
    $("draft").value = "";
    traceDraft();
    [...pending].forEach(dropPending);
    stopAnswer();
    goToEnd("instant");
  } catch (problem) {
    onScroll();
    complain("Not sent: " + problem.message);
  } finally {
    isSending = false;
  }
};

$("draft").oninput = () => { traceDraft(); showHints(); };
$("draft").onscroll = followDraft;
$("draft").onblur = hideHints;
$("draft").onclick = showHints;
$("draft").onkeydown = event => {
  if (!event.isComposing && !event.shiftKey && steersHints(event.key)) { event.preventDefault(); return; }
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); $("write").requestSubmit(); }
  if (event.key === "Escape" && answered) stopAnswer();
};

$("draft").onpaste = event => {
  if (!event.clipboardData.files.length) return;
  event.preventDefault();
  addFiles(event.clipboardData.files);
};

$("where").onclick = offerTargets;
$("current").onclick = offerChannels;
$("attach").onclick = () => $("files").click();
$("files").onchange = () => { addFiles([...$("files").files]); $("files").value = ""; };
const main = document.querySelector("main");
main.ondragenter = main.ondragover = event => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  $("drop").hidden = false;
};

main.ondragleave = event => { if (!main.contains(event.relatedTarget)) $("drop").hidden = true; };
main.ondrop = event => {
  $("drop").hidden = true;
  if (!event.dataTransfer.files.length) return;
  event.preventDefault();
  addFiles([...event.dataTransfer.files]);
};

$("answering").querySelector("button").onclick = stopAnswer;
$("leave").onclick = () => ask("/api/logout", {}).then(showLogin, complain);
$("list").addEventListener("scroll", onScroll, { passive: true });
$("find").onclick = () => $("search").hidden ? openSearch("here") : closeSearch();
$("unfind").onclick = () => { closeSearch(); $("find").focus(); };
$("here").onclick = $("anywhere").onclick = event => {
  seeksAll = event.target === $("anywhere");
  $("wanted").focus();
  seek().catch(failSeek);
};

$("wanted").oninput = () => { clearTimeout(seekTimer); seekTimer = setTimeout(() => seek().catch(failSeek), 150); };
$("search").querySelector("form").onsubmit = event => { event.preventDefault(); seek().then(() => $("results").querySelector("button")?.focus(), failSeek); };
$("search").onkeydown = stepResults;
document.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.code === "KeyK" && !$("inside").hidden && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    openSearch("here");
  }
});
$("end").onclick = () => goToEnd("smooth");
$("create").onclick = () => $("naming").hidden ? openNaming() : closeNaming();
$("naming").onsubmit = event => { event.preventDefault(); createChannel().catch(complain); };
$("newname").oninput = () => { if ($("misnamed").textContent) misname(problemOf($("newname").value.trim().replace(/^#+/, ""))); };
$("newname").onkeydown = event => { if (event.key === "Escape") { closeNaming(); ($("create").checkVisibility() ? $("create") : $("current")).focus(); } };
$("more").onclick = () => offer($("more"), channel);
$("options").onkeydown = stepMenu;
document.addEventListener("keydown", event => { if (event.key === "Tab") document.documentElement.classList.add("by-keyboard"); }, true);
document.addEventListener("pointerdown", event => {
  document.documentElement.classList.remove("by-keyboard");
  if (!$("options").contains(event.target)) closeMenu();
  if (!$("naming").contains(event.target) && !$("create").contains(event.target)) closeNaming();
}, true);
$("line").onwheel = event => { $("line").scrollLeft += event.deltaY; };
document.addEventListener("scroll", event => { if (event.target !== $("options") && ![$("where"), $("current")].includes(menuFrom)) closeMenu(); }, { capture: true, passive: true });
addEventListener("blur", () => closeMenu());
addEventListener("resize", () => closeMenu());
document.addEventListener("contextmenu", event => {
  if (event.shiftKey || event.target.closest("input, textarea, #login, dialog")) return;
  event.preventDefault();
  if ($("options").contains(event.target)) return;
  const at = event.clientX || event.clientY ? null : event.target.getBoundingClientRect();
  openMenu(menuFor(event.target), at ? at.left + 8 : event.clientX, at ? at.top + 8 : event.clientY);
});
$("keep").onclick = () => $("removal").close();
$("remove").onclick = removeChannel;
$("notice").lastElementChild.onclick = () => { $("notice").hidden = true; $("list").focus({ preventScroll: true }); };
$("menu").onclick = openPanel;
$("scrim").onclick = closePanel;
$("side").onkeydown = event => { if (event.key === "Escape") closePanel(); };
$("close").onclick = () => $("viewer").close();
$("back").onclick = () => showImage(shownImage - 1);
$("next").onclick = () => showImage(shownImage + 1);
$("sheet").onclick = event => { if (event.target === $("sheet")) $("viewer").close(); else $("sheet").classList.toggle("actual"); };
$("viewer").onkeydown = event => {
  if (event.key === "ArrowLeft") showImage(shownImage - 1);
  if (event.key === "ArrowRight") showImage(shownImage + 1);
};

document.addEventListener("visibilitychange", wake);
addEventListener("online", wake);
addEventListener("pagehide", () => source?.close());
addEventListener("pageshow", event => {
  if (!event.persisted) return;
  wasLost = true;
  listen();
});
new ResizeObserver(() => {
  main.style.setProperty("--write-height", $("write").offsetHeight + "px");
  stay();
}).observe($("write"));
new ResizeObserver(stay).observe($("list"));
new ResizeObserver(stay).observe($("thread"));
$("fold").onclick = () => {
  if (localStorage.getItem(FOLDED) === null) localStorage.setItem(FOLDED, ""); else localStorage.removeItem(FOLDED);
  drawFold();
};
setInterval(() => { if (!$("inside").hidden && !document.hidden) refresh().catch(() => {}); }, 60000);
drawFold();
begin();
