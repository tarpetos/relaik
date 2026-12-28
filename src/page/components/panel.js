import { icon, label, make } from "../shared/dom.js";
import { openMenuBy } from "./menu.js";
import {
  colored,
  face,
  isMine,
  me,
  personOf,
  present,
  stateOf,
} from "../shared/people.js";
import { claim } from "../shared/room.js";
import { onChoose } from "./channels.js";

const NEAR = 2 * 60 * 1000;
const GLIDE = 250;
const FOLDED = "folded";
const { room, side, present: teams, self, leave, fold, scrim } = claim("panel");
const { menu: opener } = claim("panel-button");
let timer = 0;
let entriesFor = () => [];

export function fillAgentMenu(entries) {
  entriesFor = entries;
}

export function onLeave(action) {
  leave.onclick = action;
}

function drawAgent(agent) {
  const isAway = !agent.is_waiting && Date.now() - agent.last_seen >= NEAR;
  const name = agent.name.split("/")[1] ?? agent.name;
  const state = stateOf(agent);
  const node = make(
    "li.agent",
    face(agent.name),
    make("span", name),
    make("small", state),
  );
  node.classList.toggle("waits", agent.is_waiting);
  node.classList.toggle("away", isAway);
  node.dataset.name = agent.name;
  node.title = `${agent.name}, ${state}`;
  return node;
}

function drawTeam(person, agents) {
  const owner = make("div.owner", face(person), make("span", person));
  owner.dataset.name = person;
  owner.title = person;
  const kind = isMine(person) ? "li.team.mine" : "li.team";
  return colored(
    make(kind, owner, make("ul", ...agents.map(drawAgent))),
    person,
  );
}

export function drawPanel() {
  const agents = [...present].sort(
    (one, other) =>
      other.is_waiting - one.is_waiting || other.last_seen - one.last_seen,
  );
  const agentsByPerson = Map.groupBy(agents, (agent) => personOf(agent.name));
  const people = [...agentsByPerson.keys()].sort(
    (one, other) => isMine(other) - isMine(one),
  );
  const nobody = make("li.nobody", "No agents yet");
  teams.replaceChildren(
    ...(people.length
      ? people.map((person) => drawTeam(person, agentsByPerson.get(person)))
      : [nobody]),
  );
  self.replaceChildren(face(me), make("strong", me));
}

function glide(state) {
  side.classList.add("glides");
  clearTimeout(timer);
  timer = setTimeout(() => side.classList.remove("glides"), GLIDE);
  side.classList.toggle("roams", state === "open");
  opener.setAttribute("aria-expanded", state === "open");
}

function openPanel() {
  glide("open");
  side.focus();
}

export function closePanel() {
  if (!side.classList.contains("roams")) return;
  glide("closed");
  opener.focus();
}

function drawFold() {
  const isFolded = localStorage.getItem(FOLDED) !== null;
  side.classList.toggle("folded", isFolded);
  fold.replaceChildren(icon(isFolded ? "next" : "back"));
  fold.setAttribute("aria-expanded", !isFolded);
  label(fold, isFolded ? "Expand the panel" : "Collapse the panel");
}

opener.onclick = openPanel;
scrim.onclick = closePanel;
side.onkeydown = (event) => {
  if (event.key === "Escape") closePanel();
};
fold.onclick = () => {
  if (localStorage.getItem(FOLDED) === null) localStorage.setItem(FOLDED, "");
  else localStorage.removeItem(FOLDED);
  drawFold();
};
room.addEventListener("contextmenu", (event) => {
  const name = event.target.closest(".agent, .owner")?.dataset.name;
  if (name) openMenuBy(event, entriesFor(name));
});
onChoose(closePanel);
drawFold();
