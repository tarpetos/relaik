const VECTORS = "http://www.w3.org/2000/svg";
const ICONS = new URL("../icons.svg", import.meta.url);

export function make(kind, ...content) {
  const [tag, ...classes] = kind.split(".");
  const node = document.createElement(tag);
  if (classes.length) node.className = classes.join(" ");
  node.append(...content);
  return node;
}

export const iconAddress = (name) => `${ICONS}#i-${name}`;

export function icon(name) {
  const picture = document.createElementNS(VECTORS, "svg");
  const use = document.createElementNS(VECTORS, "use");
  picture.setAttribute("class", "icon");
  picture.setAttribute("aria-hidden", "true");
  use.setAttribute("href", iconAddress(name));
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

export function refill(parent, ...nodes) {
  const old = [...parent.children];
  const isSame =
    nodes.length === old.length &&
    nodes.every((node, index) => node.isEqualNode(old[index]));
  if (!isSame) parent.replaceChildren(...nodes);
}

export function focusStill(node) {
  node?.focus({ preventScroll: true });
}

export function placeInWindow(node, left, origin = 0) {
  const furthest = innerWidth - node.offsetWidth - 8;
  node.style.left = `${Math.max(8, Math.min(left, furthest)) - origin}px`;
}

function copyByEvent(text) {
  let isCopied = false;
  const take = (event) => {
    event.clipboardData.setData("text/plain", text);
    event.preventDefault();
    isCopied = true;
  };
  document.addEventListener("copy", take, true);
  document.execCommand("copy");
  document.removeEventListener("copy", take, true);
  return isCopied;
}

export async function copy(text) {
  if (!navigator.clipboard) return copyByEvent(text);
  return navigator.clipboard.writeText(text).then(
    () => true,
    () => false,
  );
}
