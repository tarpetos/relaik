import { isOwn } from "./people.js";
import { askMessages } from "./relay.js";

const PART_SIZE = 60;

export const isNew = (entry) => !entry.verdict && !isOwn(entry);

function takeVerdict(message, { from, verdict }) {
  message.verdicts = { ...message.verdicts, [from]: verdict };
  if (verdict === "withdrawn") delete message.verdicts[from];
}

export class Conversation extends EventTarget {
  channel = null;
  messages = [];
  isLoaded = false;
  hasOlder = false;
  hasNewer = false;
  follows = true;
  newCount = 0;
  firstNew = null;

  #ask;
  #turn = 0;
  #newByChannel = new Map();
  #requests = new Set();
  #isLoadingOlder = false;
  #isLoadingNewer = false;

  constructor(ask) {
    super();
    this.#ask = ask;
  }

  covers(message) {
    return this.channel === null || message.channel === this.channel;
  }

  messageOf(id) {
    return this.messages.find((message) => message.id === id);
  }

  newCountIn(channel) {
    return this.#newByChannel.get(channel)?.count ?? 0;
  }

  channels() {
    const loaded = this.messages.map((message) => message.channel);
    return new Set([...loaded, ...this.#newByChannel.keys()]);
  }

  follow() {
    this.follows = true;
    this.newCount = 0;
  }

  leaveEnd() {
    this.follows = false;
  }

  open(channel) {
    if (channel !== this.channel) {
      this.#clear();
      this.firstNew = this.#newByChannel.get(channel)?.first ?? null;
      this.channel = channel;
      if (channel === null) this.#newByChannel.clear();
      else this.#newByChannel.delete(channel);
    }
    return this.load();
  }

  async load() {
    this.#turn++;
    const part = await this.#fetch({});
    if (!part) return;
    const [hasOlder] = part.hasMore;
    if (hasOlder && !part.messages.length) return this.load();
    this.hasOlder = hasOlder;
    this.hasNewer = false;
    this.follow();
    this.#replace(part.messages);
  }

  async loadOlder() {
    if (!this.hasOlder || this.#isLoadingOlder) return;
    this.#isLoadingOlder = true;
    try {
      const part = await this.#fetch({ before: this.messages[0].id });
      if (!part) return;
      [this.hasOlder] = part.hasMore;
      this.messages = [...part.messages, ...this.messages];
      this.#tell("older", part.messages);
    } finally {
      this.#isLoadingOlder = false;
    }
  }

  async loadNewer() {
    if (!this.hasNewer || this.#isLoadingNewer) return;
    this.#isLoadingNewer = true;
    try {
      const part = await this.#fetch({ after: this.messages.at(-1).id });
      if (!part) return;
      [this.hasNewer] = part.hasMore;
      this.messages.push(...part.messages);
      this.#tell("newer", part.messages);
    } finally {
      this.#isLoadingNewer = false;
    }
  }

  async find(id) {
    if (!this.isLoaded || this.messageOf(id)) return this.messageOf(id);
    this.#turn++;
    const part = await this.#fetch({ before: id + 1 }, { after: id });
    if (!part) return;
    if (!part.messages.some((message) => message.id === id))
      return this.#findElsewhere(id);
    [this.hasOlder, this.hasNewer] = part.hasMore;
    this.leaveEnd();
    this.#replace(part.messages);
    return this.messageOf(id);
  }

  receive(entries) {
    for (const entry of entries) {
      this.#requests.forEach(({ arrived }) => arrived.push(entry));
      if (entry.verdict) this.#judge(entry);
      else if (!this.covers(entry)) this.#countElsewhere(entry);
      else if (this.isLoaded && !this.messageOf(entry.id)) this.#add(entry);
    }
    this.#tell("received");
  }

  async forget(channel) {
    const isKept = (message) => message.channel !== channel;
    const left = this.messages.filter(isKept);
    this.#newByChannel.delete(channel);
    this.#requests.forEach((request) => {
      request.forgotten.add(channel);
      request.arrived = request.arrived.filter(isKept);
    });
    if (left.length === this.messages.length) return;
    if (!left.length) {
      this.#clear();
      return this.load();
    }
    this.messages = left;
    this.#recount();
    this.#tell("replaced");
  }

  #tell(change, detail) {
    this.dispatchEvent(new CustomEvent(change, { detail }));
  }

  #clear() {
    this.messages = [];
    this.isLoaded = this.hasOlder = this.hasNewer = false;
    this.newCount = 0;
    this.firstNew = null;
  }

  #replace(messages) {
    this.#turn++;
    this.messages = messages;
    this.isLoaded = true;
    this.#tell("replaced");
  }

  async #findElsewhere(id) {
    const turn = this.#turn;
    const [message] = await this.#ask({ after: id - 1, limit: 1 });
    if (turn !== this.#turn) return;
    if (message?.id === id) return message;
    throw new Error("This message is not there any more");
  }

  async #fetch(...wanted) {
    const turn = this.#turn;
    const place = this.channel === null ? {} : { channel: this.channel };
    const request = { arrived: [], forgotten: new Set() };
    this.#requests.add(request);
    try {
      const loaded = await Promise.all(
        wanted.map((side) =>
          this.#ask({ limit: PART_SIZE, ...side, ...place }),
        ),
      );
      if (turn !== this.#turn) return null;
      const found = loaded.flat();
      const hasMore = loaded.map(({ length }) => length === PART_SIZE);
      const { before, after } = wanted.at(-1);
      const reachesEnd = !before && !(after && hasMore.at(-1));
      const newest = found.at(-1)?.id ?? 0;
      const isMissing = (entry) =>
        !entry.verdict && entry.id > newest && this.covers(entry);
      const messages = [
        ...found.filter(({ channel }) => !request.forgotten.has(channel)),
        ...(reachesEnd ? request.arrived.filter(isMissing) : []),
      ];
      for (const entry of request.arrived.filter(({ verdict }) => verdict)) {
        const message = messages.find(({ id }) => id === entry.reply_to);
        if (message) takeVerdict(message, entry);
      }
      return { messages, hasMore };
    } finally {
      this.#requests.delete(request);
    }
  }

  #judge(entry) {
    const message = this.messageOf(entry.reply_to);
    if (!message) return;
    takeVerdict(message, entry);
    this.#tell("verdict", message);
  }

  #add(message) {
    if (!this.follows && isNew(message) && ++this.newCount === 1)
      this.firstNew = message.id;
    if (this.hasNewer) return;
    this.messages.push(message);
    this.#tell("arrived", message);
  }

  #countElsewhere(entry) {
    if (!isNew(entry)) return;
    const { count, first } = this.#newByChannel.get(entry.channel) ?? {
      count: 0,
      first: entry.id,
    };
    this.#newByChannel.set(entry.channel, { count: count + 1, first });
  }

  #recount() {
    if (this.firstNew === null || this.hasNewer) return;
    const left = this.messages.filter(
      (message) => message.id >= this.firstNew && isNew(message),
    );
    this.firstNew = left[0]?.id ?? null;
    this.newCount = Math.min(this.newCount, left.length);
  }
}

export const conversation = new Conversation(askMessages);
