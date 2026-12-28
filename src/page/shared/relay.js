const REFUSED = "Enter the token again";
let signOut = () => {};

export let limits;

export function onSignedOut(action) {
  signOut = action;
}

export async function ask(method, path, body) {
  const json = body && {
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
  const response = await fetch(path, { method, ...json });
  if (response.status === 401 && path !== "/api/login") {
    signOut();
    throw new Error(REFUSED);
  }
  if (!response.ok) throw new Error(await response.text());
  return response.headers.get("content-type")?.includes("json")
    ? response.json()
    : null;
}

export async function askState() {
  const state = await ask("GET", "/api/state");
  ({ limits } = state);
  return state;
}

export function askMessages(part) {
  return ask("GET", `/api/messages?${new URLSearchParams(part)}`);
}

export function upload(path, file, onProgress) {
  return new Promise((done, fail) => {
    const request = new XMLHttpRequest();
    request.open(
      "POST",
      `${path}?${new URLSearchParams({ name: file.name || "file" })}`,
    );
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.onload = () => {
      if (request.status === 200) return done(JSON.parse(request.responseText));
      if (request.status === 401) signOut();
      fail(new Error(request.status === 401 ? REFUSED : request.responseText));
    };
    request.onerror = () => fail(new Error("The connection broke off"));
    request.send(file);
  });
}
