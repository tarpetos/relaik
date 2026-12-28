import { execFile, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const COMMAND = ["run", "--quiet", "--locked", "--"];

function addressOf(server) {
  return new Promise((done, fail) => {
    server.stdout.once("data", (line) =>
      done(String(line).match(/http:\/\/[^,]+/)[0]),
    );
    server.once("exit", (code) =>
      fail(new Error(`The relay ended with ${code}`)),
    );
  });
}

export async function startRelay(...names) {
  const folder = mkdtempSync(join(tmpdir(), "relaik-page-"));
  const settings = (listen) => ({
    env: { ...process.env, RELAIK_DATA: folder, RELAIK_LISTEN: listen },
  });
  const tokens = {};
  for (const name of names) {
    const added = await run("cargo", [...COMMAND, "add", name], settings(""));
    tokens[name] = added.stdout.trim();
  }
  const start = (listen) =>
    spawn("cargo", [...COMMAND, "serve"], {
      ...settings(listen),
      stdio: ["ignore", "pipe", "inherit"],
    });
  let server = start("127.0.0.1:0");
  const address = await addressOf(server);

  async function ask(path, headers, body, method = "POST") {
    const options = {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    };
    const response = await fetch(address + path, options);
    if (!response.ok) throw new Error(`${path}: ${await response.text()}`);
    return response.json();
  }

  const asPerson = (name) => ({ cookie: `agent-relay=${tokens[name]}` });

  function call(agent, tool, parameters = {}) {
    const [person, name] = agent.split("/");
    const headers = {
      authorization: `Bearer ${tokens[person]}`,
      "x-agent-name": name,
    };
    const call = { name: tool, arguments: parameters };
    return ask("/mcp", headers, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: call,
    });
  }

  async function stop() {
    const ended = new Promise((done) => server.once("exit", done));
    server.kill();
    await ended;
  }

  return {
    address,
    tokens,
    call,
    post: (person, channel, text, reply_to) =>
      ask("/api/messages", asPerson(person), { channel, text, reply_to }),
    judge: (person, message, verdict) =>
      ask("/api/verdicts", asPerson(person), { message, verdict }),
    remove: (person, channel) =>
      ask(`/api/channels/${channel}`, asPerson(person), {}, "DELETE"),
    async restart(meanwhile) {
      await stop();
      await meanwhile();
      server = start(new URL(address).host);
      await addressOf(server);
    },
    async end() {
      await stop();
      rmSync(folder, { recursive: true });
    },
  };
}
