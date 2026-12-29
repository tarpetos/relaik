import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { pause, startBrowser } from "./browser.mjs";
import { startRelay } from "./relay.mjs";

const LONG = 300;
const PHONE = { width: 350, height: 860, scheme: "dark" };
let browser;

async function postFirstMessages(relay, people) {
  for (const person of people) await relay.call(`${person}/web`, "overview");
  const task = await relay.post(
    "ann",
    "general",
    "@bob/web please add a dark theme to the settings page.",
  );
  await relay.call("bob/web", "post_message", {
    channel: "general",
    text: "Two ways:\n\n1. **Follow the system** with `light-dark()`\n2. A switch\n\n> please add\n\n| a | b |\n|---|--:|\n| 1 | 2 |",
    reply_to: task.id,
  });
  await relay.judge("ann", task.id + 1, "like");
  await relay.call("bob/web", "post_message", {
    channel: "general",
    text: "Done:\n\n```css\n:root { color: red; }\n```",
  });
  await relay.post(
    "ann",
    "general",
    "Looks good. @ann/api does anything else read the old setting?",
    task.id + 1,
  );
  await relay.call("ann/web", "post_message", {
    channel: "general",
    text: "Checked, @bob: only this page.",
    reply_to: task.id,
  });
  await relay.post("bob", "general", "Great, then we can release it today.");
  await relay.post("bob", "backend", "The endpoint is gone.");
  await relay.post("bob", "design", "New icons are ready.");
  await relay.post("bob", "news", "The first news.");
  await relay.post("bob", "uploads", "Large files go here.");
}

async function fill(relay, channel, count) {
  for (let number = 1; number <= count; number++) {
    await relay.post(
      number % 7 < 3 ? "ann" : "bob",
      channel,
      `number${number}.${number % 5 ? "" : "\n\nSecond paragraph"}`,
    );
  }
}

function check(name, settings, work) {
  const {
    path = "/",
    person = "ann",
    people = ["ann", "bob"],
    messages = {},
    ...screen
  } = settings;
  it(name, async () => {
    const relay = await startRelay(...people);
    let page;
    try {
      await postFirstMessages(relay, people);
      for (const [channel, count] of Object.entries(messages))
        await fill(relay, channel, count);
      page = await browser.openPage({
        address: relay.address,
        token: relay.tokens[person],
        ...screen,
      });
      await page.open(path);
      if (person)
        await page.until(
          () => one("#inside")?.hidden === false && one("#messages > *"),
        );
      await work(page, relay);
      assert.deepEqual(page.problems, []);
    } finally {
      await page?.close();
      await relay.end();
    }
  });
}

const textIn = (page, selector) =>
  page.run((selector) => one(selector)?.textContent.trim(), selector);
const isShown = (page, selector) =>
  page.run((selector) => !!one(selector)?.checkVisibility(), selector);
const isGone = (page, selector) =>
  page.until((selector) => !one(selector)?.checkVisibility(), selector);
const isFocused = (page, selector) =>
  page.until((selector) => focused().matches(selector), selector);
const holds = (page, selector, text) =>
  page.until(
    (selector, text) => one(selector)?.textContent.includes(text),
    selector,
    text,
  );
const isOpen = (page, name) =>
  page.until(
    (name) => one("#line [aria-current=true]")?.dataset.name === name,
    name,
  );
const isAtEnd = (page) =>
  page.until(() => {
    const list = one("#list");
    return list.scrollHeight - list.clientHeight - list.scrollTop < 5;
  });
const numbersIn = (page) =>
  page.run(() =>
    all("#messages .words")
      .map((words) => Number(words.textContent.match(/^number(\d+)\./)?.[1]))
      .filter(Boolean),
  );
const isUnbroken = (numbers) =>
  numbers.every((number, index) => !index || number === numbers[index - 1] + 1);
const write = async (page, text) => {
  await page.click("#draft");
  await page.type(text);
  await page.key("Enter");
};

const addFiles = (page, ...files) =>
  page.run(async (files) => {
    const picture = document.createElement("canvas");
    picture.getContext("2d").fillRect(0, 0, 9, 9);
    const image = await new Promise((done) => picture.toBlob(done));
    const chosen = new DataTransfer();
    for (const [name, text] of files)
      chosen.items.add(
        text === undefined
          ? new File([image], name, { type: "image/png" })
          : new File([text], name),
      );
    one("#files").files = chosen.files;
    one("#files").dispatchEvent(new Event("change"));
  }, files);
const menuOpens = (page) =>
  page.until(() => one("#options").matches(":popover-open"));

async function openMessage(page, number) {
  await page.key("k", { withControl: true });
  await page.type(`number${number}.`);
  await holds(page, "#tally", "found in");
  await page.click("#results button");
  await holds(page, "article.shown", `number${number}.`);
}

async function assertGroups(page) {
  const { days, dates, isSplit } = await page.run(() => ({
    days: all("#messages .day").length,
    dates: new Set(
      all("#messages time").map((time) =>
        new Date(time.dateTime).toDateString(),
      ),
    ).size,
    isSplit: all("#messages .group + .group").some((group) => {
      return (
        group.querySelector(".head .who").textContent ===
        group.previousElementSibling.querySelector(".head .who").textContent
      );
    }),
  }));
  assert.equal(days, dates);
  assert.ok(!isSplit);
}

before(async () => {
  browser = await startBrowser();
});

after(() => browser?.end());

describe("page", { concurrency: 6 }, () => {
  check(
    "opens newest messages and loads older ones",
    { path: "/#long", messages: { long: LONG } },
    async (page) => {
      await isAtEnd(page);
      assert.deepEqual(
        [(await numbersIn(page)).length, (await numbersIn(page)).at(-1)],
        [60, LONG],
      );
      await page.until(() => {
        const list = one("#list");
        list.scrollTop = list.scrollTop > 1000 ? list.scrollTop - 1000 : 0;
        return all("article").length >= 120;
      });
      assert.ok(isUnbroken(await numbersIn(page)));
      await assertGroups(page);
    },
  );

  check(
    "reads old messages while new ones come",
    { path: "/#reading", messages: { reading: 150 } },
    async (page, relay) => {
      await openMessage(page, 20);
      const isInView = await page.run(() => {
        const card = one("article.shown").getBoundingClientRect(),
          list = one("#list").getBoundingClientRect();
        return card.top >= list.top && card.bottom <= list.bottom;
      });
      assert.ok(isInView && (await isShown(page, "#end")));
      await relay.post("bob", "reading", "number151.");
      await holds(page, "#end", "1 new");
      assert.ok(!(await numbersIn(page)).includes(151));
      await page.until(() => {
        const list = one("#list");
        list.scrollTop = list.scrollHeight;
        return one("#messages").textContent.includes("number151.");
      });
      await isGone(page, "#end");
      assert.ok(isUnbroken(await numbersIn(page)));
      await assertGroups(page);
      await openMessage(page, 20);
      await relay.post("bob", "reading", "number152.");
      await holds(page, "#end", "1 new");
      await page.click("#end");
      await isGone(page, "#end");
      await holds(page, "#messages", "number152.");
      await isAtEnd(page);
      assert.ok(await isShown(page, ".fresh-line"));
      await openMessage(page, 20);
      await write(page, "sent while reading");
      await holds(page, "#messages", "sent while reading");
      await isAtEnd(page);
    },
  );

  check(
    "lights up message whole time again",
    { path: "/#reading", messages: { reading: 150 } },
    async (page) => {
      await openMessage(page, 30);
      await pause(900);
      await openMessage(page, 30);
      await pause(1100);
      assert.ok(await isShown(page, "article.shown"));
      await isGone(page, "article.shown");
    },
  );

  check(
    "answers old message and jumps to it",
    { path: "/#long", messages: { long: LONG } },
    async (page, relay) => {
      const [{ id }] = await page.run(() =>
        fetch("/api/messages?limit=1&channel=long&before=230").then(
          (response) => response.json(),
        ),
      );
      await relay.post("bob", "long", "late answer", id);
      await holds(page, "#messages", "late answer");
      assert.equal(
        await textIn(page, "article:last-child .strip[data-missing]"),
        `Answers #${id}`,
      );
      await page.click(".strip[data-missing]");
      await page.until((id) => one(`#m${id}`)?.matches(".shown"), id);
      await page.click(`#m${id} button.answer`);
      await isFocused(page, "#draft");
      assert.ok(await isShown(page, "#answering"));
      await page.key("Escape");
      assert.ok(!(await isShown(page, "#answering")));
    },
  );

  check(
    "lights up both kinds of messages",
    { path: "/#general" },
    async (page) => {
      for (const kind of [".group.ours", ".group:not(.ours)"]) {
        const target = await page.run((kind) => {
          const cards = all(`${kind} article`),
            strips = all(".strip");
          const isTarget = (strip, card) =>
            strip.querySelector(".said").textContent.slice(0, 8) ===
            card.querySelector(".words").textContent.trim().slice(0, 8);
          const strip = strips.find((strip) =>
            cards.some((card) => isTarget(strip, card)),
          );
          strip.id = "strip";
          return {
            id: cards.find((card) => isTarget(strip, card)).id,
            color: getComputedStyle(cards.find((card) => isTarget(strip, card)))
              .backgroundColor,
          };
        }, kind);
        await page.click("#strip");
        await page.until(
          ({ id, color }) =>
            getComputedStyle(one(`#${id}`)).backgroundColor !== color,
          target,
        );
        await page.run(() => one("#strip").removeAttribute("id"));
      }
    },
  );

  check("draws text of messages", { path: "/#general" }, async (page) => {
    const parts = await page.run(() =>
      [
        "strong",
        ".item",
        "blockquote",
        "td.right",
        "pre code",
        ".words .at",
      ].map((part) => all(`#messages ${part}`).length),
    );
    assert.ok(
      parts.every((count) => count > 0),
      parts.join(),
    );
    const mentions = await page.run(() => [
      ...new Set(
        all(".at").map((node) => {
          const { color, backgroundColor, fontWeight, borderRadius } =
            getComputedStyle(node);
          return [color, backgroundColor, fontWeight, borderRadius].join(" ");
        }),
      ),
    ]);
    assert.equal(mentions.length, 1);
  });

  check("copies code with icon only", { path: "/#general" }, async (page) => {
    const look = () =>
      page.run(() => {
        const button = one(".block button");
        return [
          button.textContent,
          button.title,
          button.offsetWidth,
          button.offsetHeight,
        ].join();
      });
    assert.equal(await look(), ",Copy,28,28");
    await page.click(".block button");
    await page.until(() => one(".block button").title === "Copied");
    assert.equal(await look(), ",Copied,28,28");
    assert.equal(
      await page.run(() => navigator.clipboard.readText()),
      ":root { color: red; }",
    );
    await page.until(() => one(".block button").title === "Copy");
  });

  check(
    "collapses side panel and remembers it",
    { path: "/#general" },
    async (page) => {
      const isWide = (width) =>
        page.until((width) => one("#side")?.offsetWidth === width, width);
      await page.click("#fold");
      await isWide(76);
      await page.reload();
      await isWide(76);
      await page.click("#fold");
      await isWide(264);
    },
  );

  check(
    "shows people in colors of their own",
    { path: "/#general", people: ["ann", "bob", "dan", "eve", "kim", "lea"] },
    async (page) => {
      const colors = await page.run(() =>
        all("#present > .team").map((team) =>
          team.style.getPropertyValue("--person"),
        ),
      );
      assert.deepEqual([colors.length, new Set(colors).size], [6, 6]);
      assert.ok(await page.run(() => one("#present > .team").matches(".mine")));
      await page.click(".team:not(.mine) .agent", "right");
      await page.click("#options button");
      await page.until(() => /^@\w+\/web $/.test(one("#draft").value));
    },
  );

  check("chooses channel to write in", {}, async (page, relay) => {
    assert.equal(await textIn(page, "#where"), "general");
    await page.click("#where");
    const offered = await page.run(() =>
      all("#options button span").map((node) => node.textContent),
    );
    assert.ok(
      ["backend", "design", "general", "news"].every((name) =>
        offered.includes(name),
      ),
      offered.join(),
    );
    assert.equal(await textIn(page, "#options .chosen span"), "general");
    const isAbove = await page.run(
      () =>
        one("#options").getBoundingClientRect().bottom <=
        one("#where").getBoundingClientRect().top,
    );
    assert.ok(isAbove);
    await relay.post("bob", "backend", "comes while the list is open");
    await holds(page, "#messages", "comes while the list is open");
    const wires = await page.run(() =>
      all("#options .stop + .stop").map((stop) => {
        const middle = (node) => {
          const box = node.getBoundingClientRect();
          return box.left + box.width / 2;
        };
        const style = getComputedStyle(stop, "::before");
        const wire =
          stop.getBoundingClientRect().left +
          parseFloat(style.left) +
          parseFloat(style.marginLeft) +
          1;
        return Math.abs(wire - middle(stop.querySelector(".icon")));
      }),
    );
    assert.ok(
      wires.length > 2 && wires.every((gap) => gap < 0.6),
      wires.join(),
    );
    await page.key("ArrowUp");
    await page.key("Enter");
    await isFocused(page, "#draft");
    const chosen = await textIn(page, "#where");
    assert.notEqual(chosen, "general");
    await page.type("into another channel");
    await page.key("Enter");
    await holds(page, "#messages", "into another channel");
    const place = await page.run(() => {
      const groups = all("#messages .group");
      return groups
        .find((group) => group.textContent.includes("into another channel"))
        .querySelector(".place").textContent;
    });
    assert.equal(place, chosen);
    await page.click("article button.answer");
    assert.ok(!(await isShown(page, "#where")));
    await page.click("#answering button");
    assert.ok(await isShown(page, "#where"));
  });

  check(
    "offers actions with right click",
    { path: "/#general" },
    async (page) => {
      await page.click(".group:not(.ours) article", "right");
      await holds(page, "#options", "Copy message");
      await page.key("Escape");
      await isGone(page, "#options");
      await page.run(() =>
        getSelection().selectAllChildren(one(".group.ours .words p")),
      );
      await page.click(".group.ours .words p", "right");
      await holds(page, "#options", "Quote selection");
      await page.run(() =>
        all("#options button")
          .find((button) => button.textContent === "Quote selection")
          .click(),
      );
      await page.until(() => one("#draft").value.startsWith("> "));
      assert.ok(await isShown(page, "#answering"));
    },
  );

  check("searches", { path: "/#general" }, async (page) => {
    await page.key("k", { withControl: true });
    await isFocused(page, "#wanted");
    await page.type("setting");
    await page.until(() => all("#results button mark").length >= 2);
    await page.click("#anywhere");
    await holds(page, "#tally", "all channels");
    await page.click("#wanted");
    await page.key("ArrowDown");
    await isFocused(page, "#results button");
    await page.key("Enter");
    await isGone(page, "#search");
    await page.until(() => one("article.shown"));
    await page.click("#find");
    await page.key("Escape");
    await isFocused(page, "#find");
  });

  check(
    "gives verdict and takes it back",
    { path: "/#general" },
    async (page) => {
      const button = ".group:not(.ours) article [data-verdict=dislike]";
      await page.click(button);
      await page.until(
        (button) => one(button).matches(".given[aria-pressed=true]"),
        button,
      );
      await page.click(button);
      await page.until(
        (button) => one(button).matches("[aria-pressed=false]:not(.given)"),
        button,
      );
    },
  );

  check("stands in line", { path: "/#general" }, async (page) => {
    const { strips, gaps } = await page.run(async () => {
      const box = (selector) => one(selector).getBoundingClientRect();
      const middle = (node) => {
        const { top, height } = node.getBoundingClientRect();
        return top + height / 2;
      };
      const field = box(".box"),
        left = box(".group:not(.ours) .face").left,
        right = box(".ours .face").right,
        list = box("#list");
      one("#find").click();
      const wanted = box("#wanted"),
        endSearch = box("#endSearch");
      const above = one("#wanted")
        .getRootNode()
        .elementFromPoint(wanted.left + 50, wanted.top + 4).id;
      one("#endSearch").click();
      return {
        strips: all(".strip").flatMap((strip) =>
          [...strip.children].map((part) => middle(part) - middle(strip)),
        ),
        gaps: {
          edges:
            left - list.left - (list.left + one("#list").clientWidth - right),
          field: Math.max(
            Math.abs(field.left - left),
            Math.abs(field.right - right),
          ),
          search: Math.max(
            Math.abs(wanted.left - field.left),
            Math.abs(endSearch.right - field.right),
          ),
          bottom: innerHeight - list.bottom,
          above: above === "wanted" ? 0 : above,
        },
      };
    });
    assert.ok(
      strips.length > 2 && strips.every((gap) => Math.abs(gap) <= 0.1),
      strips.join(),
    );
    assert.ok(
      Object.values(gaps).every((gap) => Math.abs(gap) < 1),
      JSON.stringify(gaps),
    );
  });

  check(
    "keeps last message above writing field",
    { path: "/#general" },
    async (page) => {
      const isAbove = () =>
        page.until(() => {
          const last = all("article").at(-1).getBoundingClientRect().bottom;
          return (
            Math.abs(one(".box").getBoundingClientRect().top - last - 20) < 1.5
          );
        });
      await isAbove();
      await page.click("#draft");
      await page.type("line\n".repeat(8));
      await page.until(() => one("#draft").clientHeight > 150);
      await isAbove();
    },
  );

  check(
    "fits writing field to its text",
    { path: "/#general", width: 900 },
    async (page) => {
      const height = () =>
        page.run(() => {
          const draft = one("#draft");
          return {
            isWhole: draft.scrollHeight <= draft.clientHeight + 1,
            height: draft.clientHeight,
          };
        });
      await page.click("#draft");
      await page.type(
        "@ann/api and some more words that fit into two lines at most in this field",
      );
      const wide = await height();
      await page.resize(400, 720);
      const narrow = await height();
      assert.ok(
        wide.isWhole && narrow.isWhole && narrow.height > wide.height,
        JSON.stringify([wide, narrow]),
      );
    },
  );

  check(
    "tints names, code and quotes in writing field",
    { path: "/#general" },
    async (page) => {
      const tints = () =>
        page.run(() =>
          all("#trace :is(.at, code, .cited)").map((node) => node.textContent),
        );
      await page.click("#draft");
      await page.type("hi @ann/w");
      await isFocused(page, "#draft[aria-activedescendant]");
      await page.key("Tab");
      assert.deepEqual(await tints(), ["@ann/web"]);
      await page.type("@nobody `x @bob` **@bob** @all");
      assert.deepEqual(await tints(), ["@ann/web", "`x @bob`", "@bob", "@all"]);
      await page.run(() => one("#draft").select());
      await page.type("> said @bob\nplain\n```js\n@bob > no\n```\n@bob");
      assert.deepEqual(await tints(), [
        "> said @bob",
        "@bob",
        "```js",
        "@bob > no",
        "```",
        "@bob",
      ]);
      assert.ok(
        await page.run(() => one("#trace").textContent === one("#draft").value),
      );
    },
  );

  check("sends images and files", { path: "/#design" }, async (page) => {
    await addFiles(
      page,
      ["square.png"],
      ["circle.png"],
      ["notes.txt", "some words"],
      ["other.txt", "more words"],
    );
    await page.until(() => all("#pending li").length === 4);
    await page.click("#pending li:last-child button");
    await page.until(() => all("#pending li").length === 3);
    await page.click("#send");
    await holds(page, "article .file", "notes.txt10 bytes");
    await isGone(page, "#pending");
    assert.equal(
      await page.run(() =>
        fetch(one("article .file").href).then((response) => response.text()),
      ),
      "some words",
    );
    await page.click(".image");
    await holds(page, "#viewer", "square.pngann, 300 × 150, 1 of 2");
    await page.click("#next");
    await holds(page, "#viewer", "circle.png");
    await page.key("Escape");
    await isGone(page, "#viewer");
  });

  check(
    "keeps words typed during upload",
    { path: "/#uploads" },
    async (page) => {
      await page.slowDown(200000);
      await addFiles(page, ["large.txt", "x".repeat(200000)]);
      await holds(page, "#pending", "large.txt");
      await write(page, "here it is");
      await holds(page, "#pending", "%");
      await page.type(" and one more thought");
      await holds(page, "#messages", "large.txt");
      await isGone(page, "#pending");
      assert.equal(
        await page.run(() => one("#draft").value),
        "and one more thought",
      );
    },
  );

  check("says what cannot be sent", { path: "/#general" }, async (page) => {
    const files = Array.from({ length: 11 }, (_, number) => [
      `${number}.txt`,
      "words",
    ]);
    await addFiles(page, ...files);
    await holds(page, "#failed", "A message has at most 10 files");
    assert.equal(await page.run(() => all("#pending li").length), 10);
  });

  check(
    "enters with token and leaves",
    { person: null },
    async (page, relay) => {
      await page.until(() => one("#login")?.checkVisibility());
      await page.click("#token");
      await page.type("wrong");
      await page.key("Enter");
      await holds(page, "#refused", "This token is not known");
      await page.run(() => one("#token").select());
      await page.type(relay.tokens.ann);
      await page.key("Enter");
      await holds(page, "#self strong", "ann");
      await page.click("#leave");
      await page.until(
        () => one("#login").checkVisibility() && one("#inside").hidden,
      );
      page.problems.splice(0);
    },
  );

  check("turns leave button red under mouse", {}, async (page) => {
    const isRed = () =>
      getComputedStyle(one("#leave")).color ===
      getComputedStyle(one("#refused")).color;
    assert.equal(await page.run(isRed), false);
    await page.hover("#leave");
    await page.until(isRed);
  });

  check("keeps every part in closed room", {}, async (page) => {
    const { reached, isClaimedOnce } = await page.run(() => {
      const hosts = all("*").filter((node) => node.matches(":defined"));
      const rooms = hosts.filter((node) => node.localName.startsWith("page-"));
      const ids = all("[id]").filter((node) => node.getRootNode() !== document);
      const isTaken = ({ localName }) => {
        try {
          customElements.define(localName, class extends HTMLElement {});
        } catch {
          return true;
        }
      };
      return {
        reached: [
          ...rooms.filter((host) => host.shadowRoot),
          ...ids.filter(({ id }) => document.getElementById(id)),
        ].map((node) => node.id || node.localName),
        isClaimedOnce: rooms.length > 10 && rooms.every(isTaken),
      };
    });
    assert.deepEqual(reached, []);
    assert.ok(isClaimedOnce);
  });

  check("keeps chosen theme", { scheme: "light" }, async (page) => {
    const back = () =>
      page.run(() => getComputedStyle(document.body).backgroundColor);
    const choose = async (text) => {
      await page.click("#theme");
      await holds(page, "#options:popover-open", text);
      const names = await page.run(() =>
        all("#options button").map((node) => node.innerText),
      );
      await page.click(`#options button:nth-child(${names.indexOf(text) + 1})`);
    };
    const light = await back();
    await choose("Dark");
    const dark = await back();
    assert.notEqual(dark, light);
    await page.reload();
    await page.until(() => one("#inside")?.hidden === false);
    assert.equal(await back(), dark);
    await choose("Like the system");
    assert.equal(await back(), light);
  });

  check(
    "chooses channel from list on phone",
    { path: "/#general", ...PHONE },
    async (page, relay) => {
      assert.deepEqual(
        await Promise.all(
          ["#current", "#line", "#create"].map((selector) =>
            isShown(page, selector),
          ),
        ),
        [true, false, false],
      );
      assert.equal(await textIn(page, "#current span"), "general");
      await relay.post("bob", "backend", "for the phone");
      await holds(page, "#current .new", "new");
      await page.click("#current");
      const list = await page.run(() => {
        const menu = one("#options").getBoundingClientRect(),
          range = document.createRange();
        const buttons = all("#options button");
        const starts = buttons.map((button) => {
          range.selectNodeContents(button.querySelector("span"));
          return Math.round(range.getBoundingClientRect().left * 10);
        });
        return {
          names: buttons.map(
            (button) => button.querySelector("span").textContent,
          ),
          isInLine: new Set(starts).size === 1,
          isInside:
            menu.left >= 0 &&
            menu.right <= innerWidth &&
            menu.bottom <= innerHeight,
          isTappable: buttons.every((button) => button.offsetHeight >= 40),
          isNarrow: document.documentElement.scrollWidth <= innerWidth,
        };
      });
      assert.deepEqual(list.names.slice(-2), ["All channels", "New channel"]);
      assert.ok(
        list.isInLine && list.isInside && list.isTappable && list.isNarrow,
        JSON.stringify(list),
      );
      await page.click("#options .stop");
      await holds(page, "#current span", "backend");
      await holds(page, "#messages", "for the phone");
      await page.click("#current");
      await page.click("#options button:nth-last-child(2)");
      await holds(page, "#current span", "All channels");
    },
  );

  check(
    "names channel on phone",
    { path: "/#general", ...PHONE },
    async (page) => {
      await page.click("#current");
      await page.click("#options button:last-child");
      await isFocused(page, "#newName");
      assert.ok(!(await isShown(page, "#current")));
      assert.ok(
        await page.run(
          () => one("#line").scrollWidth <= one("#line").clientWidth,
        ),
      );
      await page.type("bad name");
      await page.key("Enter");
      await holds(page, "#misnamed", "A space");
      assert.ok(
        await page.run(
          () => one("#misnamed").getBoundingClientRect().right <= innerWidth,
        ),
      );
      await page.key("Escape");
      await isFocused(page, "#current");
    },
  );

  check("breaks line on phone", { path: "/#news", ...PHONE }, async (page) => {
    await write(page, "one");
    await page.type("two");
    assert.equal(await page.run(() => one("#draft").value), "one\ntwo");
    await page.click("#send");
    await holds(page, "#messages", "one\ntwo");
    await page.until(() => !one("#draft").value);
    assert.equal(await page.run(() => one("#draft").scrollTop), 0);
  });

  check(
    "goes to end on phone",
    { path: "/#long", messages: { long: LONG }, ...PHONE },
    async (page) => {
      await isAtEnd(page);
      await page.until(() => {
        one("#list").scrollTop -= 1500;
        return one("#end").checkVisibility();
      });
      await page.click("#end");
      await isAtEnd(page);
      await page.click("#menu");
      await isFocused(page, "#side");
      await page.key("Escape");
      await isFocused(page, "#menu");
    },
  );

  check("creates channel and deletes it", {}, async (page, relay) => {
    await page.click("#line [data-name=general]");
    await isOpen(page, "general");
    await page.click("#create");
    await isFocused(page, "#newName");
    await page.until(() => {
      const box = (node) => node.getBoundingClientRect(),
        field = box(one("#newName"));
      const last = box(all("#channels .stop").at(-1)),
        naming = box(one("#naming"));
      return [
        naming.left - last.right,
        field.top + field.height / 2 - last.top - last.height / 2,
      ].every((gap) => Math.abs(gap) < 1);
    });
    await page.type("bad name");
    await page.key("Enter");
    await holds(page, "#misnamed", "A space");
    await page.click("#draft");
    await isGone(page, "#naming");
    await page.click("#create");
    await page.type("ideas");
    await relay.post("bob", "backend", "comes while somebody types");
    await holds(page, "#line [data-name=backend]", "new");
    await isFocused(page, "#newName");
    await page.key("Enter");
    await isOpen(page, "ideas");
    await isFocused(page, "#draft");
    assert.ok(!(await isShown(page, "#more")));
    await holds(
      page,
      "#messages .empty",
      "Write the first message to create #ideas",
    );
    await page.type("first idea");
    await page.key("Enter");
    await holds(page, "#messages article", "first idea");
    await page.click("#more");
    assert.equal(
      await textIn(page, "#options"),
      "Search in #ideasDelete channel",
    );
    await page.click("#options .bad");
    await holds(page, "#deletion", "1 message goes with it");
    await page.click("#delete");
    await isOpen(page, "");
    await page.until(
      () => !one("#line [data-name=ideas]") && !one("#deletion").open,
    );
    await page.click("#create");
    await page.type("made-by-button");
    await page.click("#finish");
    await isOpen(page, "made-by-button");
  });

  check("stays in channel while deleting another", {}, async (page, relay) => {
    await relay.post("bob", "general", "stays");
    await relay.post("bob", "old", "goes");
    await page.click("#line [data-name=general]");
    await holds(page, "#line [data-name=old]", "old");
    await page.run(() =>
      one("#line [data-name=old]").dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      ),
    );
    await page.click("#options .bad");
    await page.click("#delete");
    await isGone(page, "#line [data-name=old]");
    await isOpen(page, "general");
    await holds(page, "#messages", "stays");
  });

  check("shows table cells in strip", {}, async (page, relay) => {
    const cells = await relay.post("bob", "general", "| a \\| b | c |");
    await relay.post("ann", "general", "about the cells", cells.id);
    await page.until(() =>
      all(".strip").some((strip) => strip.textContent.includes("a | b, c")),
    );
  });

  check("shows new messages on their channel", {}, async (page, relay) => {
    await page.click("#line [data-name=general]");
    await isOpen(page, "general");
    await relay.post("bob", "backend", "something new");
    await holds(page, ".stop.fresh [data-name=backend]", "1 new");
    await page.click("#line [data-name=backend]");
    await isOpen(page, "backend");
    await page.until(
      () => one(".fresh-line") && !one(".stop.fresh [data-name=backend]"),
    );
    assert.equal(await page.run(() => location.hash), "#backend");
  });

  check("names days anew after midnight", {}, async (page, relay) => {
    await page.run(() => {
      const { now } = Date;
      window.passMidnight = () => (Date.now = now);
      Date.now = () => now() + 24 * 60 * 60 * 1000;
    });
    await page.click("#line [data-name=general]");
    await holds(page, "#messages .day", "Yesterday");
    await page.run(() => window.passMidnight());
    await relay.post("bob", "backend", "wakes the page");
    await holds(page, "#messages .day", "Today");
  });

  check(
    "stays in place after upload",
    { path: "/#backend", messages: { long: 100 } },
    async (page) => {
      await page.slowDown(200000);
      await addFiles(page, ["large.txt", "x".repeat(200000)]);
      await holds(page, "#pending", "large.txt");
      await page.click("#send");
      await holds(page, "#pending", "%");
      await page.click("#line [data-name=long]");
      await holds(page, "#messages", "number100.");
      await page.run(() => (one("#list").scrollTop = 500));
      await isGone(page, "#pending");
      await pause(200);
      assert.ok(await isShown(page, "#end"));
    },
  );

  check(
    "holds still while older messages load",
    { path: "/#long", messages: { long: 130 } },
    async (page) => {
      await isAtEnd(page);
      const before = await page.run(() => {
        const card = all("article")[10];
        card.classList.add("watched");
        one("#list").scrollTop = 500;
        return card.getBoundingClientRect().top;
      });
      await page.until(() => all("article").length > 60);
      const after = await page.run(
        () => one("article.watched").getBoundingClientRect().top,
      );
      assert.ok(Math.abs(after - before) <= 1, `${before} ${after}`);
    },
  );

  check("shows rings only with Tab", {}, async (page) => {
    await page.click("#line [data-name=general]");
    await isOpen(page, "general");
    const ring = () =>
      page.run(() => {
        const { outlineStyle } = getComputedStyle(focused());
        return outlineStyle === "none" ? "" : focused().outerHTML.slice(0, 80);
      });
    const press = async (name) => {
      await page.key(name);
      assert.equal(await ring(), "", name);
    };
    const click = async (selector) => {
      await page.click(selector);
      assert.equal(await ring(), "", selector);
    };
    await click("#messages .day");
    for (const name of ["Shift", "PageUp", "End", "ArrowUp", "a"])
      await press(name);
    for (const selector of ["#find", "#endSearch", "#find"])
      await click(selector);
    await press("Escape");
    await click("#create");
    await press("Escape");
    await click("#draft");
    await click("#more");
    await press("Escape");
    await click(".strip");
    await press("ArrowDown");
    await page.key("Tab");
    assert.notEqual(await ring(), "");
    await click("#messages .day");
  });

  check(
    "leaves channel that somebody else deletes",
    {},
    async (page, relay) => {
      await relay.post("bob", "short-lived", "soon gone");
      await page.click("#line [data-name=short-lived]");
      await holds(page, "#messages", "soon gone");
      await relay.remove("bob", "short-lived");
      await holds(page, "#notice", "bob deleted #short-lived");
      await isOpen(page, "");
      assert.ok(!(await textIn(page, "#messages")).includes("soon gone"));
    },
  );

  check(
    "leaves channel that was deleted while page was away",
    { path: "/#general" },
    async (page, relay) => {
      await page.run(() => {
        const { fetch } = window;
        window.fetch = async (...request) => {
          const response = await fetch(...request);
          await new Promise((done) => setTimeout(done, 500));
          return response;
        };
        dispatchEvent(new PageTransitionEvent("pagehide"));
      });
      await relay.remove("bob", "news");
      await page.run(() =>
        dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
      );
      await pause(200);
      await page.click("#line [data-name=news]");
      await holds(page, "#notice", "Somebody deleted #news");
      await isOpen(page, "");
    },
  );

  check("opens channel while messages come", {}, async (page, relay) => {
    for (const channel of ["general", "backend"]) {
      await page.click(`#line [data-name=${channel}]`, "left", async () => {
        await relay.post("bob", "backend", "comes while button is pressed");
        await relay.post("bob", `later-${channel}`, "makes new channel");
        await holds(page, "#channels", `later-${channel}`);
      });
      await isOpen(page, channel);
    }
  });

  check("scrolls long list to chosen channel", {}, async (page, relay) => {
    for (let number = 10; number < 40; number++)
      await relay.post("bob", `more${number}`, "one");
    await page.until(() => all("#channels li").length === 35);
    await page.click("#where");
    await page.run(() =>
      all("#options button")
        .find((button) => button.textContent.startsWith("more30"))
        .click(),
    );
    await page.click("#where");
    const list = await page.run(() => {
      const menu = one("#options").getBoundingClientRect(),
        chosen = focused().getBoundingClientRect();
      return {
        top: menu.top,
        isSeen: chosen.top >= menu.top && chosen.bottom <= menu.bottom,
        text: focused().textContent,
      };
    });
    assert.ok(
      list.top >= 8 && list.isSeen && list.text.startsWith("more30"),
      JSON.stringify(list),
    );
  });

  check(
    "keeps answer begun during upload",
    { path: "/#news" },
    async (page) => {
      await page.slowDown(200000);
      await addFiles(page, ["large.txt", "x".repeat(200000)]);
      await holds(page, "#pending", "large.txt");
      await write(page, "the file");
      await holds(page, "#pending", "%");
      await page.click("article button.answer");
      await page.type("my answer");
      await holds(page, "#messages", "large.txt");
      await isGone(page, "#pending");
      assert.ok(await isShown(page, "#answering"));
    },
  );

  check("completes names in place", { path: "/#general" }, async (page) => {
    const complete = async (text, caret, expected) => {
      await page.click("#draft");
      await page.type(text);
      await page.until(() => !one("#hints").hidden);
      await page.run(
        (caret) => one("#draft").setSelectionRange(caret, caret),
        caret,
      );
      await pause(100);
      await page.key("Enter");
      await page.until(
        (expected) => one("#draft").value === expected,
        expected,
      );
      await page.run(() => (one("#draft").value = ""));
    };
    await complete("thanks @bob", 11, "thanks @bob ");
    await complete("@bob/we", 5, "@bob/web ");
  });

  check("keeps words after taken name", { path: "/#general" }, async (page) => {
    for (const words of ["please fix it", ". Thanks", "a new one"]) {
      await page.click("#draft");
      await page.type(words);
      await page.run(() => one("#draft").setSelectionRange(0, 0));
      await page.type(words.startsWith("a") ? "@" : "@bob");
      await page.until(() => !one("#hints").hidden);
      await page.key("Enter");
      await page.until(() => one("#hints").hidden);
      const text = await page.run(() => one("#draft").value);
      assert.ok(text.startsWith("@") && text.endsWith(` ${words}`), text);
      await page.run(() => (one("#draft").value = ""));
    }
  });

  check(
    "follows strip into another channel",
    { path: "/#design" },
    async (page, relay) => {
      const [{ id }] = await page.run(() =>
        fetch("/api/messages?channel=backend&search=endpoint").then(
          (response) => response.json(),
        ),
      );
      await relay.call("bob/web", "post_message", {
        channel: "design",
        text: "about the endpoint",
        reply_to: id,
      });
      await holds(page, "#messages", "about the endpoint");
      await page.click("article:last-child [data-missing]");
      await isOpen(page, "backend");
      await holds(page, "article.shown", "The endpoint is gone.");
    },
  );

  check(
    "shows links and tables whole",
    { path: "/#design" },
    async (page, relay) => {
      const wiki = "https://example.org/wiki/Relay_(disambiguation)";
      await relay.post(
        "bob",
        "design",
        `${wiki} [a](https://a.org/a),[b](https://b.org)\n\n| x | y |\n|---|---|\n| - | - |\n| a \\| b | c |`,
      );
      await holds(page, "#messages", "disambiguation");
      const shown = await page.run(() => ({
        links: all(".words a").map((link) => link.href),
        rows: all(".table tr").map((row) =>
          [...row.children].map((cell) => cell.textContent),
        ),
      }));
      assert.deepEqual(shown.links, [
        wiki,
        "https://a.org/a",
        "https://b.org/",
      ]);
      assert.deepEqual(shown.rows, [
        ["x", "y"],
        ["-", "-"],
        ["a | b", "c"],
      ]);
    },
  );

  check(
    "shows links by their names",
    { path: "/#design" },
    async (page, relay) => {
      const text =
        '[PR **64**](https://a.org/pull/64): [[x] y](https://b.org/a_(b)), ![plan](https://c.org/plan.png "Plan") and [local](src/main.rs)';
      const shown = "PR 64: [x] y, plan and [local](src/main.rs)";
      const { id } = await relay.post("bob", "design", text);
      await relay.post("bob", "design", "Merged.", id);
      await holds(page, "#messages", "Merged.");
      const links = await page.run(() =>
        all(".words a").map((link) => [link.textContent, link.href]),
      );
      assert.deepEqual(links, [
        ["PR 64", "https://a.org/pull/64"],
        ["[x] y", "https://b.org/a_(b)"],
        ["plan", "https://c.org/plan.png"],
      ]);
      await holds(page, ".words:has(a)", shown);
      await holds(page, ".strip .said", shown);
      assert.equal(await page.run(() => all(".strip a").length), 0);
      await page.click("#find");
      await page.type("pull/64");
      await holds(page, ".result p", shown);
    },
  );

  check("shows italic words", { path: "/#design" }, async (page, relay) => {
    const text =
      "Forces *NVIDIA's files* open, **not *ours* or `*.rs`**, ***ever***, (*see `*.js` and **this***).";
    const shown =
      "Forces NVIDIA's files open, not ours or *.rs, ever, (see *.js and this).";
    const { id } = await relay.post("bob", "design", text);
    await relay.post("bob", "design", "Merged.", id);
    await holds(page, "#messages", "Merged.");
    const drawn = await page.run(() => {
      const textsOf = (selector) =>
        all(`.words ${selector}`).map((node) => node.textContent);
      return {
        italic: textsOf("em"),
        bold: textsOf("strong"),
        style: getComputedStyle(one(".words em")).fontStyle,
      };
    });
    assert.deepEqual(drawn, {
      italic: ["NVIDIA's files", "ours", "ever", "see *.js and this"],
      bold: ["not ours or *.rs", "ever", "this"],
      style: "italic",
    });
    await holds(page, ".words:has(em)", shown);
    await holds(page, ".strip .said", shown);
    await page.click("#find");
    await page.type("NVIDIA");
    await holds(page, ".result p", shown);
  });

  check(
    "keeps asterisks that mark nothing",
    { path: "/#design" },
    async (page, relay) => {
      const lines = [
        "2*3*4, 2 * 3 * 4, (w+1)*(h+1)*(d+1), ширина*висота*глибина",
        "*.js and *.ts, src/*, lib/*, *_test.go or test_*, *test*.js",
        "src/**/*.js, lib/**/*.js, test/**/*.js",
        "f(*args, **more), g(*args, **more), h(*args, **more), count(*)",
        'data[*].id and items[*].name, {"Action": "*", "Resource": "*"}',
        "^.*error.*$ and --exclude=*test* here",
      ];
      const code = "glob *foo* **bar**";
      const text = `${lines.join("\n\n")}\n\n\`\`\`sh\n${code}\n\`\`\``;
      await relay.post("bob", "design", text);
      for (const line of [...lines, code])
        await holds(page, "article:last-child .words", line);
      const marked = "article:last-child .words :is(em, strong)";
      assert.equal(await page.run((marked) => all(marked).length, marked), 0);
      await page.click("#find");
      await page.type("ширина");
      await holds(page, ".result p", [...lines, code].join(" "));
    },
  );

  check("keeps marks as typed in draft", {}, async (page) => {
    const text =
      "see [PR 64](https://a.org/pull/64), *soft* and **hard *both***";
    await page.click("#draft");
    await page.type(text);
    await page.until(
      (text) =>
        one("#draft").value === text && one("#trace").textContent === text,
      text,
    );
  });

  check("draws tables without outer lines", {}, async (page, relay) => {
    const texts = [
      "Columns: part | side | FPS\n\n**new land**\nfort|old|23/34\nfort|new|33/36",
      "part | FPS\n--- | --:\nfort | 23",
      "`a | b | c`\n`a | b | c`\na || b || c\na || b || c",
      "- x | y | z\n- x | y | z",
      "one | two\nthree | four",
    ];
    for (const text of texts) await relay.post("bob", "general", text);
    await page.until(() => all("article").at(-1)?.textContent.includes("four"));
    const drawn = await page.run(
      (count) =>
        all("article .words")
          .slice(-count)
          .map((words) =>
            [...words.querySelectorAll("tr")].map((row) =>
              [...row.children].map((cell) => cell.outerHTML),
            ),
          ),
      texts.length,
    );
    assert.deepEqual(drawn, [
      [
        ["<td>fort</td>", "<td>old</td>", "<td>23/34</td>"],
        ["<td>fort</td>", "<td>new</td>", "<td>33/36</td>"],
      ],
      [
        ["<th>part</th>", '<th class="right">FPS</th>'],
        ["<td>fort</td>", '<td class="right">23</td>'],
      ],
      [],
      [],
      [],
    ]);
  });

  check("closes menu by its button", { path: "/#general" }, async (page) => {
    await page.click("#more");
    await menuOpens(page);
    await page.click("#more");
    await pause(200);
    assert.ok(!(await isShown(page, "#options")));
    await page.click("#more");
    await menuOpens(page);
    await page.run(() => {
      const press = { button: 2, bubbles: true };
      document.dispatchEvent(new PointerEvent("pointerdown", press));
      one("#more").click();
    });
    await menuOpens(page);
  });

  check(
    "writes above channel button on phone",
    { ...PHONE, messages: { ["m".repeat(32)]: 1 } },
    async (page) => {
      const boxes = () =>
        page.run(() =>
          ["#draft", "#attach", "#where", "#send", ".row"].map((selector) =>
            one(selector).getBoundingClientRect().toJSON(),
          ),
        );
      const isInRow = async () => {
        const [draft, attach, where, send, row] = await boxes();
        assert.ok(row.width - draft.width < 20, `${draft.width}`);
        for (const button of [attach, where, send])
          assert.ok(button.top >= draft.bottom && button.bottom <= row.bottom);
        assert.ok(attach.right < where.left && where.right < send.left);
        assert.ok(send.right <= row.right);
      };
      await isInRow();
      await page.click("#where");
      await page.click("#options .stop:nth-child(4)");
      await holds(page, "#where", "mmm");
      await isInRow();
      await page.click("article .answer");
      await isGone(page, "#where");
      const [draft, attach, , send] = await boxes();
      assert.ok(attach.right < draft.left && draft.right < send.left);
      assert.ok(Math.abs(attach.bottom - send.bottom) < 1);
    },
  );

  check(
    "fits long channel name on phone",
    { ...PHONE, messages: { ["m".repeat(32)]: 1 } },
    async (page) => {
      const isInside = () =>
        page.run(() => {
          const list = one("#list");
          const menu = one("#options").getBoundingClientRect();
          return (
            list.scrollWidth <= list.clientWidth &&
            menu.left >= 8 &&
            menu.right <= innerWidth - 8
          );
        });
      for (const button of ["#where", "#current"]) {
        await page.click(button);
        await menuOpens(page);
        assert.ok(await isInside(), button);
        await page.key("Escape");
      }
      await page.click("#find");
      await page.click("#anywhere");
      await page.type("number1");
      await holds(page, "#results", "mmm");
      assert.ok(
        await page.run(() => {
          const found = one("#results").parentNode;
          return found.scrollWidth <= found.clientWidth;
        }),
      );
    },
  );

  check("keeps menu inside window after turning phone", PHONE, async (page) => {
    await page.run((clientY) => {
      const press = { clientX: 40, clientY, bubbles: true, cancelable: true };
      one("article").dispatchEvent(new MouseEvent("contextmenu", press));
    }, PHONE.height - 60);
    await menuOpens(page);
    await page.resize(PHONE.height, PHONE.width);
    await page.until(() => {
      const { top, bottom } = one("#options").getBoundingClientRect();
      return top >= 8 && bottom <= innerHeight - 8 && bottom > top;
    });
    await page.key("Escape");
    await page.click("#theme");
    await menuOpens(page);
    await page.resize(PHONE.width, PHONE.height);
    await isGone(page, "#options");
  });

  check(
    "keeps menu beside its button while keyboard closes",
    PHONE,
    async (page) => {
      const isBeside = () =>
        page.until(() => {
          const menu = one("#options").getBoundingClientRect();
          const button = one("#where").getBoundingClientRect();
          const gap = button.top - menu.bottom;
          return gap >= 8 && gap < 9;
        });
      await page.resize(PHONE.width, PHONE.height / 2);
      await page.click("#draft");
      await page.click("#where");
      await isBeside();
      await page.resize(PHONE.width, PHONE.height);
      await page.until((height) => innerHeight === height, PHONE.height);
      await isBeside();
      await page.click("#options .stop");
      await isFocused(page, "#draft");
      await page.click("#current");
      await menuOpens(page);
      await page.resize(PHONE.height, PHONE.width);
      await isGone(page, "#options");
    },
  );

  check(
    "looks released after touch",
    { path: "/#general", ...PHONE },
    async (page) => {
      const look = (selector) =>
        page.run((selector) => {
          const { backgroundColor, color } = getComputedStyle(one(selector));
          return `${backgroundColor} ${color}`;
        }, selector);
      for (const selector of [
        "#attach",
        "#send",
        ".strip .said",
        "article .answer",
      ]) {
        const before = await look(selector);
        await page.click(selector);
        await pause(400);
        assert.equal(await look(selector), before, selector);
      }
      const highlights = await page.run(() =>
        all("button, a, li, textarea")
          .map((node) => getComputedStyle(node).webkitTapHighlightColor)
          .filter((color) => color !== "rgba(0, 0, 0, 0)"),
      );
      assert.deepEqual(highlights, []);
      const hovers = await page.run(() => {
        const rulesIn = ({ cssRules, media }) =>
          media && !matchMedia(media.mediaText).matches
            ? []
            : [...cssRules].flatMap((rule) =>
                rule.media ? rulesIn(rule) : [rule.cssText],
              );
        return all("link[rel=stylesheet]")
          .flatMap(({ sheet }) => rulesIn(sheet))
          .filter((rule) => rule.includes(":hover"));
      });
      assert.deepEqual(hovers, []);
    },
  );

  check("refuses channel name of dots", { path: "/#general" }, async (page) => {
    await page.click("#create");
    await page.type("..");
    await page.key("Enter");
    await holds(page, "#misnamed", "more than dots");
  });

  check("counts new messages in tab while hidden", {}, async (page, relay) => {
    const turn = (state) =>
      page.run((state) => {
        Object.defineProperty(document, "hidden", {
          value: state === "hidden",
          configurable: true,
        });
        document.dispatchEvent(new Event("visibilitychange"));
      }, state);
    const hasTitle = (title) =>
      page.until((title) => document.title === title, title);
    await relay.post("bob", "general", "comes while the page is open");
    await holds(page, "#messages", "while the page is open");
    await hasTitle("Relaik");
    await turn("hidden");
    const { id } = await relay.post("ann", "general", "from my phone");
    await relay.judge("bob", id, "like");
    await relay.post("bob", "backend", "one");
    await hasTitle("(1) Relaik");
    await relay.call("ann/web", "post_message", {
      channel: "general",
      text: "two",
    });
    await hasTitle("(2) Relaik");
    await turn("visible");
    await hasTitle("Relaik");
  });

  check("offers new version and keeps unsent text", {}, async (page, relay) => {
    assert.ok(!(await isShown(page, "#reload")));
    await page.run(() => {
      const { fetch } = window;
      window.isOld = true;
      window.confirm = () => window.isSure;
      window.fetch = async (path, options) => {
        const response = await fetch(path, options);
        if (path !== "/api/state") return response;
        return Response.json({ page_folder: "/page/new/" });
      };
    });
    await relay.restart(() => {});
    await page.until(() => one("#reload").checkVisibility());
    await page.resize(760, 600);
    assert.ok((await page.run(() => one("#line").clientWidth)) > 150);
    await page.click("#draft");
    await page.type("not sent yet");
    await page.click("#reload");
    assert.equal(await page.run(() => one("#draft").value), "not sent yet");
    await page.run(() => {
      window.isSure = true;
      one("#reload").click();
    });
    await page.until(() => !window.isOld && one("#messages article"));
    assert.ok(!(await isShown(page, "#reload")));
    page.problems.splice(0);
  });

  check("shows short channel whole", { path: "/#news" }, async (page) => {
    assert.equal(
      await page.run(() => one("#list").scrollHeight),
      await page.run(() => one("#list").clientHeight),
    );
  });

  check(
    "offers selection on whole list",
    { path: "/#long", messages: { long: LONG } },
    async (page) => {
      await isAtEnd(page);
      await page.run(() => (one("#list").scrollTop = 900));
      await page.until(() => one("#end").checkVisibility());
      await page.run(() => {
        getSelection().selectAllChildren(all("article .words p")[20]);
        one("#end").dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
        );
      });
      await holds(page, "#options", "Quote selection");
    },
  );

  check("catches up after relay was away", {}, async (page, relay) => {
    await relay.restart(() => pause(3000));
    await relay.post("bob", "general", "after the break");
    await holds(page, "#messages", "after the break");
    await page.until(() => !one("#link").textContent);
    page.problems.splice(0);
  });
});
