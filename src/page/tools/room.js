const rooms = new WeakMap();

export function claim(name) {
  let room;
  customElements.define(
    `page-${name}`,
    class extends HTMLElement {
      constructor() {
        super();
        room = this.attachInternals().shadowRoot;
        rooms.set(this, room);
      }
    },
  );
  room.addEventListener("contextmenu", keepFieldMenu);
  const named = [...room.querySelectorAll("[id]")];
  return { room, ...Object.fromEntries(named.map((node) => [node.id, node])) };
}

function keepFieldMenu(event) {
  if (event.target.closest("input, textarea")) event.stopPropagation();
}

export function rememberFocus() {
  let focused = document.activeElement;
  while (rooms.get(focused)?.activeElement)
    focused = rooms.get(focused).activeElement;
  return () => {
    if (focused.isConnected) focused.focus({ preventScroll: true });
  };
}
