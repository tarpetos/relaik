import { claim } from "../shared/room.js";

const {
  viewer,
  sheet,
  name: title,
  about,
  back,
  next,
  close,
} = claim("viewer");
const picture = sheet.firstElementChild;
let images = [];
let shown = 0;
let writer = "";

export const imageAddress = (image) => `/images/${image.id}`;

export const isViewing = () => viewer.open;

export function view(message, index) {
  images = message.images;
  writer = message.from;
  show(index);
  viewer.showModal();
  close.focus();
}

function show(index) {
  shown = (index + images.length) % images.length;
  const { name, width, height } = images[shown];
  const place = images.length > 1 ? `, ${shown + 1} of ${images.length}` : "";
  sheet.classList.remove("actual");
  Object.assign(picture, {
    src: imageAddress(images[shown]),
    alt: name,
    width,
    height,
  });
  title.textContent = name;
  about.textContent = `${writer}, ${width} × ${height}${place}`;
  back.hidden = next.hidden = images.length < 2;
}

close.onclick = () => viewer.close();
back.onclick = () => show(shown - 1);
next.onclick = () => show(shown + 1);
sheet.onclick = (event) => {
  if (event.target === sheet) viewer.close();
  else sheet.classList.toggle("actual");
};
viewer.onkeydown = (event) => {
  if (images.length < 2) return;
  if (event.key === "ArrowLeft") show(shown - 1);
  if (event.key === "ArrowRight") show(shown + 1);
};
