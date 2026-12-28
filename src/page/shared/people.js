import { icon, make } from "./dom.js";

const COLORS = 6;
const EVERYBODY = "all";
const MINUTE = 60 * 1000;
const colors = new Map();

export let me = "";
export let present = [];

export const personOf = (name) => name.split("/")[0];
export const isMine = (name) => personOf(name) === me;
export const isOwn = ({ kind, from }) => kind === "person" && from === me;

export function takePeople(state) {
  me = state.name;
  present = state.present;
  [me, ...present.map((agent) => personOf(agent.name))].sort().forEach(colorOf);
}

function freeColor(person) {
  let sum = 2166136261;
  for (const letter of person)
    sum = Math.imul(sum ^ letter.codePointAt(0), 16777619) >>> 0;
  const wanted = ((sum ^ (sum >>> 15)) >>> 8) % COLORS;
  const taken = new Set(colors.values());
  const steps = Array.from(
    { length: COLORS },
    (_, step) => (wanted + step) % COLORS,
  );
  return steps.find((color) => !taken.has(color)) ?? wanted;
}

function colorOf(name) {
  const person = personOf(name);
  if (person === EVERYBODY) return "var(--soft)";
  if (!colors.has(person)) colors.set(person, freeColor(person));
  return `var(--p${colors.get(person) + 1})`;
}

export function colored(node, name) {
  node.style.setProperty("--person", colorOf(name));
  return node;
}

export function face(name) {
  const node = name.includes("/")
    ? make("span.face.bot", icon("bot"))
    : make("span.face", name[0].toUpperCase());
  node.setAttribute("aria-hidden", "true");
  return colored(node, name);
}

export const nameTag = (name) => make("span.who", name);

export function isKnown(name) {
  const known = present.flatMap((agent) => [
    agent.name,
    ...agent.name.split("/"),
  ]);
  return [...known, me, EVERYBODY].some(
    (other) => other.toLowerCase() === name.toLowerCase(),
  );
}

export function stateOf(agent) {
  const minutes = Math.round((Date.now() - agent.last_seen) / MINUTE);
  if (agent.is_waiting) return "waiting";
  if (!agent.last_seen) return "asleep";
  if (minutes < 1) return "active now";
  return minutes < 120
    ? `${minutes} min ago`
    : `${Math.round(minutes / 60)} h ago`;
}

export function namesWith(part) {
  const people = [...new Set(present.map((agent) => personOf(agent.name)))];
  const all = [
    ...present.map((agent) => ({ name: agent.name, about: stateOf(agent) })),
    ...people.map((person) => ({
      name: person,
      about: `all agents of ${person}`,
    })),
    { name: EVERYBODY, about: "everybody" },
  ];
  const wanted = part.toLowerCase();
  const isWhole = ({ name }) => name.toLowerCase() === wanted;
  return [
    ...all.filter(isWhole),
    ...all.filter(
      (hint) => !isWhole(hint) && hint.name.toLowerCase().includes(wanted),
    ),
  ];
}
