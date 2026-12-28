const VECTORS = "http://www.w3.org/2000/svg";

export const $ = (id) => document.getElementById(id);

export function make(kind, ...content) {
  const [tag, ...classes] = kind.split(".");
  const node = document.createElement(tag);
  if (classes.length) node.className = classes.join(" ");
  node.append(...content);
  return node;
}

export function icon(name) {
  const picture = document.createElementNS(VECTORS, "svg");
  const use = document.createElementNS(VECTORS, "use");
  picture.setAttribute("class", "icon");
  picture.setAttribute("aria-hidden", "true");
  use.setAttribute("href", `#i-${name}`);
  picture.append(use);
  return picture;
}

export function label(button, text) {
  button.title = text;
  button.setAttribute("aria-label", text);
}

export function iconButton(kind, name, text, action) {
  const button = make(kind, icon(name));
  button.type = "button";
  button.onclick = action;
  label(button, text);
  return button;
}

export function badge(count) {
  return count ? [make("span.new", `${count} new`)] : [];
}

export function focusStill(node) {
  node?.focus({ preventScroll: true });
}

export function placeWithin(node, left, width) {
  node.style.left = `${Math.max(8, Math.min(left, width - node.offsetWidth - 8))}px`;
}

function copyBySelection(text) {
  const field = make("textarea.unseen");
  const last = document.activeElement;
  const selection = getSelection();
  const ranges = Array.from({ length: selection.rangeCount }, (_, index) =>
    selection.getRangeAt(index),
  );
  field.value = text;
  document.body.append(field);
  field.select();
  const isCopied = document.execCommand("copy");
  field.remove();
  focusStill(last);
  if (ranges.length) {
    selection.removeAllRanges();
    ranges.forEach((range) => selection.addRange(range));
  }
  return isCopied;
}

export async function copy(text) {
  if (!navigator.clipboard) return copyBySelection(text);
  return navigator.clipboard.writeText(text).then(
    () => true,
    () => false,
  );
}
