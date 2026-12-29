import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PATIENCE = 5000;
const MOST_TRIES = 20;
const CODES = {
  Tab: 9,
  Enter: 13,
  Escape: 27,
  PageUp: 33,
  End: 35,
  ArrowUp: 38,
  ArrowDown: 40,
};
const CONTROL = 2;
const NARROWEST_COMPUTER = 500;
const WITH_MOUSE =
  "--blink-settings=primaryPointerType=4,availablePointerTypes=4,primaryHoverType=2,availableHoverTypes=2";

const OPEN_ROOMS = `(${() => {
  const rooms = [document];
  const attach = HTMLElement.prototype.attachInternals;
  HTMLElement.prototype.attachInternals = function () {
    const internals = attach.call(this);
    rooms.push(internals.shadowRoot);
    return internals;
  };
  globalThis.all = (selector) =>
    rooms.flatMap((room) => [...room.querySelectorAll(selector)]);
  globalThis.one = (selector) => all(selector)[0];
  globalThis.focused = () => {
    let node = document.activeElement;
    const inside = () => rooms.find((room) => room.host === node);
    while (inside()?.activeElement) node = inside().activeElement;
    return node;
  };
}})()`;

export const pause = (time) => new Promise((done) => setTimeout(done, time));

function connect(address) {
  const socket = new WebSocket(address),
    calls = new Map(),
    eventHandlers = new Map();
  let number = 0;
  socket.onmessage = ({ data }) => {
    const { id, sessionId, method, params, result, error } = JSON.parse(data);
    if (!id) return eventHandlers.get(sessionId)?.(method, params);
    const { done, fail } = calls.get(id);
    calls.delete(id);
    if (error) fail(new Error(error.message));
    else done(result);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((done, fail) => {
      calls.set(++number, { done, fail });
      socket.send(JSON.stringify({ id: number, method, params, sessionId }));
    });
  return new Promise((done) => {
    socket.onopen = () =>
      done({ send, eventHandlers, close: () => socket.close() });
  });
}

export async function startBrowser() {
  const profile = mkdtempSync(join(tmpdir(), "relaik-browser-"));
  const options = [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    WITH_MOUSE,
  ];
  const browser = spawn(process.env.BROWSER_PROGRAM ?? "chromium", options, {
    stdio: ["ignore", "ignore", "pipe"],
  });
  const address = await new Promise((done, fail) => {
    browser.once("error", fail);
    browser.stderr.on("data", (text) => {
      const found = String(text).match(/ws:\/\/\S+/);
      if (found) done(found[0]);
    });
  });
  const { send, eventHandlers, close } = await connect(address);

  async function openPage({
    address,
    token,
    width = 1280,
    height = 720,
    scheme = "light",
  }) {
    const { browserContextId } = await send("Target.createBrowserContext");
    const { targetId } = await send("Target.createTarget", {
      url: "about:blank",
      browserContextId,
    });
    const { sessionId } = await send("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const tell = (method, params) => send(method, params, sessionId);
    const problems = [];
    eventHandlers.set(sessionId, (method, params) => {
      if (method === "Runtime.exceptionThrown")
        problems.push(params.exceptionDetails.exception?.description);
      if (method === "Log.entryAdded" && params.entry.level === "error")
        problems.push(params.entry.text);
    });

    async function run(work, ...values) {
      const expression = `(${work})(...${JSON.stringify(values)})`;
      const options = {
        expression,
        awaitPromise: true,
        returnByValue: true,
        userGesture: true,
      };
      const { result, exceptionDetails } = await tell(
        "Runtime.evaluate",
        options,
      );
      if (exceptionDetails)
        throw new Error(
          exceptionDetails.exception?.description ?? exceptionDetails.text,
        );
      return result.value;
    }

    async function until(work, ...values) {
      const end = Date.now() + PATIENCE;
      for (;;) {
        const seen = await run(work, ...values);
        if (seen) return seen;
        if (Date.now() > end)
          throw new Error(`Never came true: ${work} ${JSON.stringify(values)}`);
        await pause(25);
      }
    }

    const locate = (selector) =>
      until((selector) => {
        const node = one(selector);
        const middle = () => {
          const box = node.getBoundingClientRect();
          return [box.x + box.width / 2, box.y + box.height / 2];
        };
        const isOnTop = () =>
          node.contains(node.getRootNode().elementFromPoint(...middle()));
        if (!node?.checkVisibility()) return null;
        if (isOnTop()) {
          const note = () => (window.isHit = true);
          window.isHit = false;
          node.addEventListener("pointerdown", note, { capture: true });
          return middle();
        }
        node.scrollIntoView({ block: "center" });
        return null;
      }, selector);

    const isPhone = width < NARROWEST_COMPUTER;

    function pressWithMouse(x, y, button) {
      const send = (type) =>
        tell("Input.dispatchMouseEvent", { type, x, y, button, clickCount: 1 });
      return {
        pressed: Promise.all([send("mouseMoved"), send("mousePressed")]),
        release: () => send("mouseReleased"),
      };
    }

    function pressWithFinger(x, y) {
      const send = (type, ...touchPoints) =>
        tell("Input.dispatchTouchEvent", { type, touchPoints });
      return {
        pressed: send("touchStart", { x, y }),
        release: () => send("touchEnd"),
      };
    }

    const press = isPhone ? pressWithFinger : pressWithMouse;

    async function isHit(selector, button, whilePressed) {
      const { pressed, release } = press(...(await locate(selector)), button);
      if (whilePressed) {
        await pressed;
        await whilePressed();
      }
      await Promise.all([pressed, release()]);
      return run(() => window.isHit);
    }

    async function click(selector, button = "left", whilePressed = null) {
      for (let tries = 0; tries < MOST_TRIES; tries++)
        if (await isHit(selector, button, whilePressed)) return;
      throw new Error(`Never hit: ${selector}`);
    }

    async function hover(selector) {
      const [x, y] = await locate(selector);
      await tell("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    }

    async function key(name, { withControl = false } = {}) {
      const event = {
        key: name,
        code: name.length === 1 ? `Key${name.toUpperCase()}` : name,
        windowsVirtualKeyCode: CODES[name],
        modifiers: withControl ? CONTROL : 0,
      };
      await tell("Input.dispatchKeyEvent", {
        ...event,
        type: "keyDown",
        text: name === "Enter" ? "\r" : undefined,
      });
      await tell("Input.dispatchKeyEvent", { ...event, type: "keyUp" });
    }

    const resize = (width, height) => {
      return tell("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: isPhone,
      });
    };

    await Promise.all(
      ["Page.enable", "Runtime.enable", "Log.enable", "Network.enable"].map(
        (method) => tell(method),
      ),
    );
    await tell("Page.addScriptToEvaluateOnNewDocument", { source: OPEN_ROOMS });
    await tell("Emulation.setFocusEmulationEnabled", { enabled: true });
    await tell("Emulation.setTouchEmulationEnabled", { enabled: isPhone });
    await tell("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: scheme }],
    });
    await send("Browser.grantPermissions", {
      origin: address,
      browserContextId,
      permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"],
    });
    if (token)
      await tell("Network.setCookie", {
        name: "agent-relay",
        value: token,
        url: address,
      });
    await resize(width, height);

    return {
      problems,
      run,
      until,
      click,
      hover,
      key,
      resize,
      slowDown: (bytes) =>
        tell("Network.emulateNetworkConditions", {
          offline: false,
          latency: 0,
          downloadThroughput: bytes,
          uploadThroughput: bytes,
        }),
      type: (text) => tell("Input.insertText", { text }),
      open: (path) => tell("Page.navigate", { url: address + path }),
      reload: () => tell("Page.reload"),
      close: () => send("Target.disposeBrowserContext", { browserContextId }),
    };
  }

  async function end() {
    const ended = new Promise((done) => browser.once("exit", done));
    await send("Browser.close");
    close();
    await ended;
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }

  return { openPage, end };
}
