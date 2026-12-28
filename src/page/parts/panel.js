import { $, icon, label, make } from "../tools/dom.js";
import {
  colored,
  face,
  isMine,
  personOf,
  present,
  stateOf,
} from "../tools/people.js";
import { onChoose } from "./channels.js";

const NEAR = 2 * 60 * 1000;
const GLIDE = 250;
const FOLDED = "folded";
const inside = $("inside");
let timer = 0;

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
    (a, b) => b.is_waiting - a.is_waiting || b.last_seen - a.last_seen,
  );
  const teams = Map.groupBy(agents, (agent) => personOf(agent.name));
  const people = [...teams.keys()].sort((a, b) => isMine(b) - isMine(a));
  const nobody = make("li.nobody", "No agents yet");
  $("present").replaceChildren(
    ...(people.length
      ? people.map((person) => drawTeam(person, teams.get(person)))
      : [nobody]),
  );
}

function glide(state) {
  inside.classList.add("glides");
  clearTimeout(timer);
  timer = setTimeout(() => inside.classList.remove("glides"), GLIDE);
  inside.classList.toggle("roams", state === "open");
  $("menu").setAttribute("aria-expanded", state === "open");
}

function openPanel() {
  glide("open");
  $("side").focus();
}

export function closePanel() {
  if (!inside.classList.contains("roams")) return;
  glide("closed");
  $("menu").focus();
}

function drawFold() {
  const isFolded = localStorage.getItem(FOLDED) !== null;
  inside.classList.toggle("folded", isFolded);
  $("fold").replaceChildren(icon(isFolded ? "next" : "back"));
  $("fold").setAttribute("aria-expanded", !isFolded);
  label($("fold"), isFolded ? "Expand the panel" : "Collapse the panel");
}

$("menu").onclick = openPanel;
$("scrim").onclick = closePanel;
$("side").onkeydown = (event) => {
  if (event.key === "Escape") closePanel();
};
$("fold").onclick = () => {
  if (localStorage.getItem(FOLDED) === null) localStorage.setItem(FOLDED, "");
  else localStorage.removeItem(FOLDED);
  drawFold();
};
onChoose(closePanel);
drawFold();
