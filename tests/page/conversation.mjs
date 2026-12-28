import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { Conversation } from "../../src/page/shared/conversation.js";
import { takePeople } from "../../src/page/shared/people.js";

const PART = 60;

class MemoryRelay {
  conversation = new Conversation((part) => this.#ask(part));
  #messages = [];
  #newest = 0;
  #isHeld = false;
  #held = [];

  #ask({ limit, channel, before = Infinity, after }) {
    const found = this.#messages.filter(
      (message) =>
        (!channel || message.channel === channel) &&
        message.id < before &&
        message.id > (after ?? 0),
    );
    const part =
      after === undefined ? found.slice(-limit) : found.slice(0, limit);
    const copy = structuredClone(part);
    if (!this.#isHeld) return Promise.resolve(copy);
    return new Promise((done) => this.#held.push(() => done(copy)));
  }

  hold() {
    this.#isHeld = true;
  }

  deliver(count, first = 0) {
    this.#held.splice(first, count).forEach((send) => send());
    return nextTurn();
  }

  release() {
    this.#isHeld = false;
    return this.deliver(this.#held.length);
  }

  store(from, channel, count = 1) {
    for (let number = 0; number < count; number++) {
      const id = ++this.#newest;
      this.#messages.push({ id, from, kind: "person", channel, at: 0 });
    }
    return this.#messages.at(-1);
  }

  post(from, channel) {
    const message = this.store(from, channel);
    this.conversation.receive([structuredClone(message)]);
    return message.id;
  }

  remove(channel) {
    this.#messages = this.#messages.filter(
      (message) => message.channel !== channel,
    );
    return this.conversation.forget(channel);
  }

  judge(from, id, verdict) {
    this.conversation.receive([{ from, reply_to: id, verdict }]);
  }
}

const idsIn = ({ messages }) => messages.map(({ id }) => id);
const channelsIn = ({ messages }) => [
  ...new Set(messages.map(({ channel }) => channel)),
];
const range = (first, last) =>
  Array.from({ length: last - first + 1 }, (_, index) => first + index);

describe("conversation", () => {
  let relay;
  let conversation;

  beforeEach(() => {
    takePeople({ name: "ann", present: [] });
    relay = new MemoryRelay();
    ({ conversation } = relay);
  });

  it("counts new messages in other channels", async () => {
    await conversation.open("general");
    const first = relay.post("bob", "backend");
    relay.post("bob", "backend");
    assert.equal(conversation.newCountIn("backend"), 2);
    await conversation.open("backend");
    assert.equal(conversation.newCountIn("backend"), 0);
    assert.equal(conversation.firstNew, first);
  });

  it("never counts own messages", async () => {
    await conversation.open("general");
    relay.post("ann", "backend");
    assert.equal(conversation.newCountIn("backend"), 0);
    const first = relay.post("bob", "backend");
    await conversation.open("backend");
    assert.equal(conversation.firstNew, first);
    conversation.leaveEnd();
    relay.post("ann", "backend");
    assert.equal(conversation.newCount, 0);
  });

  it("counts new messages below person's place", async () => {
    await conversation.open("general");
    relay.post("bob", "general");
    assert.equal(conversation.newCount, 0);
    conversation.leaveEnd();
    const first = relay.post("bob", "general");
    relay.post("bob", "general");
    assert.deepEqual(
      [conversation.newCount, conversation.firstNew],
      [2, first],
    );
    conversation.follow();
    assert.equal(conversation.newCount, 0);
  });

  it("keeps first new message while channel loads", async () => {
    await conversation.open("general");
    conversation.leaveEnd();
    const first = relay.post("bob", "backend");
    relay.hold();
    const opened = conversation.open("backend");
    const second = relay.post("bob", "backend");
    relay.release();
    await opened;
    assert.deepEqual(idsIn(conversation), [first, second]);
    assert.equal(conversation.firstNew, first);
  });

  it("keeps first new message when channel opens twice", async () => {
    await conversation.open("general");
    const first = relay.post("bob", "backend");
    await Promise.all([
      conversation.open("backend"),
      conversation.open("backend"),
    ]);
    assert.equal(conversation.firstNew, first);
  });

  it("never mixes two channels", async () => {
    relay.store("bob", "general", PART * 3);
    relay.store("bob", "backend", PART * 3);
    await conversation.open("general");
    relay.hold();
    const outdated = conversation.loadOlder();
    const opened = conversation.open("backend");
    const early = conversation.loadOlder();
    relay.post("bob", "backend");
    assert.deepEqual(idsIn(conversation), []);
    await relay.deliver(1, 1);
    relay.release();
    await Promise.all([outdated, opened, early]);
    assert.deepEqual(idsIn(conversation), range(PART * 5 + 1, PART * 6 + 1));
    assert.ok(conversation.hasOlder);
    relay.hold();
    const reopened = conversation.open("general");
    await conversation.loadOlder();
    relay.release();
    await reopened;
    assert.deepEqual(channelsIn(conversation), ["general"]);
  });

  it("loads older and newer messages without gaps", async () => {
    relay.store("bob", "general", PART * 5);
    await conversation.open("general");
    await conversation.loadOlder();
    assert.deepEqual(idsIn(conversation), range(PART * 3 + 1, PART * 5));
    const found = await conversation.find(PART);
    assert.equal(found.id, PART);
    assert.ok(conversation.hasNewer && !conversation.follows);
    const newest = relay.post("bob", "general");
    assert.equal(conversation.newCount, 1);
    assert.ok(!conversation.messageOf(newest));
    while (conversation.hasNewer) await conversation.loadNewer();
    assert.deepEqual(idsIn(conversation), range(1, newest));
  });

  it("loads each part once", async () => {
    relay.store("bob", "general", PART * 5);
    await conversation.open("general");
    await Promise.all([conversation.loadOlder(), conversation.loadOlder()]);
    assert.deepEqual(idsIn(conversation), range(PART * 3 + 1, PART * 5));
    await conversation.find(PART);
    await Promise.all([conversation.loadNewer(), conversation.loadNewer()]);
    assert.deepEqual(idsIn(conversation), range(1, PART * 3));
  });

  it("finds old message while older ones load", async () => {
    relay.store("bob", "general", PART * 5);
    await conversation.open("general");
    relay.hold();
    const found = conversation.find(PART * 2);
    const older = conversation.loadOlder();
    await relay.deliver(2);
    relay.release();
    await Promise.all([older, found]);
    assert.deepEqual(idsIn(conversation), range(PART + 1, PART * 3));
  });

  it("finds message that person chose last", async () => {
    relay.store("bob", "general", PART * 9);
    await conversation.open("general");
    relay.hold();
    const searches = [PART, PART * 5].map((id) => conversation.find(id));
    await relay.deliver(2);
    relay.release();
    await Promise.all(searches);
    assert.deepEqual(idsIn(conversation), range(PART * 4 + 1, PART * 6));
  });

  it("takes messages that come during search", async () => {
    relay.store("bob", "general", PART * 3);
    await conversation.open("general");
    relay.hold();
    const first = conversation.find(1);
    relay.post("bob", "general");
    relay.release();
    await first;
    assert.deepEqual(idsIn(conversation), range(1, PART + 1));
    relay.hold();
    const found = conversation.find(PART * 3 - 1);
    await relay.deliver(1, 1);
    const newest = relay.post("bob", "general");
    relay.release();
    await found;
    assert.deepEqual(idsIn(conversation), range(PART * 2, newest));
  });

  it("finds message in another channel", async () => {
    const { id } = relay.store("bob", "backend");
    relay.store("bob", "general");
    await conversation.open("general");
    const found = await conversation.find(id);
    assert.equal(found.channel, "backend");
    assert.ok(!conversation.covers(found));
    assert.deepEqual(channelsIn(conversation), ["general"]);
    await assert.rejects(conversation.find(99), /not there any more/);
  });

  it("stays where person went during search", async () => {
    const { id } = relay.store("bob", "news");
    relay.store("bob", "general");
    relay.store("bob", "backend");
    for (const deliveries of [0, 2]) {
      await conversation.open("general");
      relay.hold();
      const found = conversation.find(id);
      await relay.deliver(deliveries);
      const opened = conversation.open("backend");
      relay.release();
      assert.equal(await found, undefined);
      await opened;
      assert.deepEqual(channelsIn(conversation), ["backend"]);
    }
  });

  it("takes verdicts that come while messages load", async () => {
    const { id } = relay.store("ann", "general");
    relay.hold();
    const opened = conversation.open("general");
    relay.judge("bob", id, "like");
    relay.release();
    await opened;
    assert.deepEqual(conversation.messageOf(id).verdicts, { bob: "like" });
    relay.judge("bob", id, "withdrawn");
    assert.deepEqual(conversation.messageOf(id).verdicts, {});
  });

  it("forgets deleted channel", async () => {
    await conversation.open(null);
    relay.post("bob", "general");
    relay.post("bob", "old");
    await relay.remove("old");
    assert.deepEqual(channelsIn(conversation), ["general"]);
    assert.equal(conversation.firstNew, null);
    conversation.leaveEnd();
    relay.post("bob", "old");
    relay.post("ann", "general");
    const first = relay.post("bob", "general");
    await relay.remove("old");
    assert.deepEqual(
      [conversation.newCount, conversation.firstNew],
      [1, first],
    );
    await conversation.open("general");
    relay.post("bob", "backend");
    assert.deepEqual(conversation.channels(), new Set(["general", "backend"]));
    await relay.remove("backend");
    assert.equal(conversation.newCountIn("backend"), 0);
    assert.deepEqual(conversation.channels(), new Set(["general"]));
  });

  it("finishes requests while channel is deleted", async () => {
    relay.store("bob", "general", PART * 2);
    relay.store("bob", "old", PART);
    relay.store("bob", "general", PART);
    relay.store("bob", "old");
    const removeDuring = async (request) => {
      relay.hold();
      const finished = request();
      const removed = relay.remove("old");
      relay.release();
      await Promise.all([finished, removed]);
    };
    await conversation.open(null);
    await removeDuring(() => conversation.loadOlder());
    assert.deepEqual(channelsIn(conversation), ["general"]);
    await conversation.loadOlder();
    assert.equal(conversation.messages.length, PART * 2);
    relay.store("bob", "old", PART);
    await conversation.open("general");
    await removeDuring(() => conversation.open(null));
    assert.deepEqual(channelsIn(conversation), ["general"]);
    assert.equal(conversation.messages.length, PART);
    relay.post("bob", "old");
    await removeDuring(() => conversation.find(1));
    assert.ok(conversation.messageOf(1));
  });
});
