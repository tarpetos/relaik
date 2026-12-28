import { make } from "./dom.js";

export function sizeText(size) {
  if (size < 1024) return `${size} bytes`;
  return size < 1048576
    ? `${Math.round(size / 1024)} KB`
    : `${(size / 1048576).toFixed(1)} MB`;
}

export function drawFileName(name, size) {
  return make("span.named", make("b", name), make("small", sizeText(size)));
}
