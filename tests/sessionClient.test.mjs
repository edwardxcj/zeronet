import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { Account, AppwriteException, Databases, Functions, Storage as AppwriteStorage } from "appwrite";

const sdk = new URL("../node_modules/appwrite/dist/esm/sdk.js", import.meta.url).href;
const source = await readFile(new URL("../src/lib/appwrite/sessionClient.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
const { SessionClient } = await import(`data:text/javascript;base64,${Buffer.from(compiled.replace(/from "appwrite"/g, `from ${JSON.stringify(sdk)}`)).toString("base64")}`);
const endpoint = "https://api.example.test/v1";
const primary = "a_session_project";
const other = "a_session_another-project";
const reply = (data, cookies, status = 200) => Response.json(data, { status, headers: cookies === undefined ? {} : { "X-Fallback-Cookies": JSON.stringify(cookies) } });
// The SDK's Node-only isomorphic-form-data dependency replaces the global with
// its stream implementation. Exercise the native browser-compatible API here.
const BrowserFormData = (await new Response(new URLSearchParams()).formData()).constructor;

function fixture(t, cookies = {}) {
  const previousWindow = globalThis.window;
  const previousFormData = globalThis.FormData;
  const values = new Map([["cookieFallback", JSON.stringify(cookies)], ["draft-preference", "keep"]]);
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
  globalThis.window = { localStorage: storage };
  globalThis.FormData = BrowserFormData;
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    globalThis.FormData = previousFormData;
  });
  const calls = [];
  const f = { client: new SessionClient().setEndpoint(endpoint).setProject("project"), calls, values, storage,
    cookies: () => JSON.parse(values.get("cookieFallback")), respond: () => reply({ $id: "viewer" }) };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const request = { url: new URL(url), ...options, headers: new Headers(options.headers) };
    calls.push(request);
    return f.respond(request);
  });
  return f;
}

test("email login ignores stale browser and fallback credentials, then SDK services use the new session", async (t) => {
  const f = fixture(t, { [primary]: "expired", [other]: "other-session" });
  f.client.setJWT("old-jwt");
  f.client.headers.Authorization = "old-authorization";
  f.client.headers["X-Appwrite-Session"] = "old-session";
  f.respond = ({ url }) => url.pathname.endsWith("/sessions/email")
    ? reply({ $id: "session-new", userId: "viewer" }, { [primary]: "new-session" })
    : reply({ $id: "viewer" });
  const account = new Account(f.client);
  assert.equal((await account.createEmailSession("test@example.test", "test-password")).$id, "session-new");
  assert.equal((await account.get()).$id, "viewer");
  const [login, current] = f.calls;
  assert.equal(login.credentials, "omit");
  for (const key of ["Cookie", "X-Fallback-Cookies", "X-Appwrite-JWT", "X-Appwrite-Session", "Authorization", "X-Appwrite-Key"]) assert.equal(login.headers.has(key), false, key);
  assert.deepEqual(JSON.parse(login.body), { email: "test@example.test", password: "test-password" });
  assert.equal(current.credentials, "omit");
  assert.deepEqual(JSON.parse(current.headers.get("X-Fallback-Cookies")), { [primary]: "new-session" });
  assert.equal(current.headers.has("X-Appwrite-JWT"), false);
  assert.equal(current.headers.get("X-Appwrite-Project"), "project");
  assert.equal(current.headers.get("X-Appwrite-Response-Format"), "1.4.0");
  assert.equal(current.redirect, "error");
  assert.deepEqual(f.cookies(), { [primary]: "new-session", [other]: "other-session" });
  assert.equal(f.values.get("draft-preference"), "keep");
});

test("a legacy browser-only session can bootstrap a fallback without sending other projects' credentials", async (t) => {
  const f = fixture(t, { [other]: "other-session" });
  f.respond = () => reply({ $id: "viewer" }, { [primary]: "bootstrapped" });
  await new Account(f.client).get();
  assert.equal(f.calls[0].credentials, "include");
  assert.equal(f.calls[0].headers.has("X-Fallback-Cookies"), false);
  await new Account(f.client).get();
  assert.equal(f.calls[1].credentials, "omit");
  assert.deepEqual(JSON.parse(f.calls[1].headers.get("X-Fallback-Cookies")), { [primary]: "bootstrapped" });
  assert.equal(f.cookies()[other], "other-session");
});

test("logout persists fallback mode across a new client so old browser cookies cannot revive the account", async (t) => {
  const f = fixture(t, { [primary]: "active", [other]: "other-session" });
  f.respond = () => reply({});
  await new Account(f.client).deleteSession("current");
  assert.equal(f.calls[0].credentials, "omit");
  assert.deepEqual(f.cookies(), { [primary]: "", [other]: "other-session" });
  const reloaded = new SessionClient().setEndpoint(endpoint).setProject("project");
  f.respond = () => reply({ type: "general_unauthorized_scope", message: "Sign in." }, undefined, 401);
  await assert.rejects(() => new Account(reloaded).get(), (error) => error instanceof AppwriteException && error.code === 401);
  assert.equal(f.calls[1].credentials, "omit");
  assert.equal(f.calls[1].headers.has("X-Fallback-Cookies"), false);
  assert.equal(f.calls.length, 2, "A private 401 must not trigger a cookie or anonymous retry");
});

test("an already-expired logout clears only this project's fallback; failed logins preserve the previous session", async (t) => {
  const f = fixture(t, { [primary]: "expired", [other]: "other-session" });
  f.respond = () => reply({ type: "user_invalid_credentials", message: "Invalid login." }, undefined, 401);
  await assert.rejects(() => new Account(f.client).createEmailSession("test@example.test", "wrong-password"), (error) => error.code === 401 && error.type === "user_invalid_credentials");
  assert.equal(f.cookies()[primary], "expired");
  await assert.rejects(() => new Account(f.client).deleteSession("current"), (error) => error.code === 401);
  assert.deepEqual(f.cookies(), { [primary]: "", [other]: "other-session" });
  assert.equal(f.calls.length, 2);
});

test("late identity and logout responses cannot overwrite a later successful login", async (t) => {
  const f = fixture(t, { [primary]: "old" });
  let releaseIdentity;
  let releaseLogout;
  f.respond = ({ url, method }) => {
    if (method === "GET") return new Promise((resolve) => { releaseIdentity = resolve; });
    if (method === "DELETE") return new Promise((resolve) => { releaseLogout = resolve; });
    return reply({ $id: "session-new" }, { [primary]: "new" });
  };
  const account = new Account(f.client);
  const oldIdentity = account.get();
  const oldLogout = account.deleteSession("current");
  await account.createEmailSession("test@example.test", "test-password");
  releaseIdentity(reply({ $id: "old-viewer" }, { [primary]: "old" }));
  releaseLogout(reply({}, {}));
  await Promise.all([oldIdentity, oldLogout]);
  assert.equal(f.cookies()[primary], "new");
});

test("a response must not overwrite a session changed in another tab, while unrelated project changes are preserved", async (t) => {
  const f = fixture(t, { [primary]: "old", [other]: "before" });
  let release;
  f.respond = () => new Promise((resolve) => { release = resolve; });
  const pending = new Account(f.client).get();
  f.storage.setItem("cookieFallback", JSON.stringify({ [primary]: "another-tab", [other]: "after" }));
  release(reply({ $id: "viewer" }, { [primary]: "old" }));
  await pending;
  assert.deepEqual(f.cookies(), { [primary]: "another-tab", [other]: "after" });
  const next = new Account(f.client).get();
  f.storage.setItem("cookieFallback", JSON.stringify({ [primary]: "another-tab", [other]: "latest" }));
  release(reply({ $id: "viewer" }, { [primary]: "rotated" }));
  await next;
  assert.deepEqual(f.cookies(), { [primary]: "rotated", [other]: "latest" });
});

test("a login superseded by another tab reports a session change instead of adopting the other account", async (t) => {
  const f = fixture(t, { [primary]: "old" });
  let release;
  f.respond = () => new Promise((resolve) => { release = resolve; });
  const login = new Account(f.client).createEmailSession("account-a@example.test", "test-password");
  f.storage.setItem("cookieFallback", JSON.stringify({ [primary]: "account-b" }));
  release(reply({ $id: "session-a" }, { [primary]: "account-a" }));
  await assert.rejects(() => login, (error) => error instanceof AppwriteException && error.type === "session_changed");
  assert.equal(f.cookies()[primary], "account-b");
});

test("Databases queries, function JSON bodies and storage multipart requests retain SDK encoding", async (t) => {
  const f = fixture(t, { [primary]: "active" });
  f.respond = () => reply({ documents: [], total: 0, $id: "file" });
  await new Databases(f.client).listDocuments("db", "users", ['equal("accountId",["viewer"])', "limit(1)"]);
  assert.deepEqual(f.calls[0].url.searchParams.getAll("queries[0]"), ['equal("accountId",["viewer"])']);
  assert.equal(f.calls[0].url.searchParams.get("queries[1]"), "limit(1)");
  await new Functions(f.client).createExecution("social", JSON.stringify({ action: "get" }), false, "/", "POST", { "content-type": "application/json" });
  assert.deepEqual(JSON.parse(f.calls[1].body), { body: '{"action":"get"}', async: false, path: "/", method: "POST", headers: { "content-type": "application/json" } });
  await new AppwriteStorage(f.client).createFile("bucket", "file", new File(["photo"], "photo.jpg", { type: "image/jpeg" }), ['read("any")']);
  const upload = f.calls[2];
  assert.equal(upload.headers.has("content-type"), false, "Fetch must add its own multipart boundary");
  assert.equal(upload.body.get("fileId"), "file");
  assert.equal(upload.body.get("file").name, "photo.jpg");
  assert.equal(upload.body.get("permissions[]"), 'read("any")');
  assert.equal(await upload.body.get("file").text(), "photo");
  assert.ok(f.calls.every((call) => call.credentials === "omit"));
});

test("transport errors and private errors stay errors; session credentials never follow a different destination", async (t) => {
  const f = fixture(t, { [primary]: "active" });
  f.respond = () => { throw new TypeError("Network unavailable"); };
  await assert.rejects(() => new Account(f.client).get(), (error) => error instanceof AppwriteException && error.code === 0);
  assert.equal(f.calls.length, 1);
  await assert.rejects(() => f.client.call("GET", new URL("https://outside.example.test/v1/account")), (error) => error.code === 400);
  await assert.rejects(() => f.client.call("GET", new URL("https://api.example.test/outside/account")), (error) => error.code === 400);
  assert.equal(f.calls.length, 1);
  assert.equal(f.cookies()[primary], "active");
});

test("a new session without a usable fallback is reported as a persistence error instead of pretending to be signed in", async (t) => {
  const f = fixture(t);
  f.respond = () => reply({ $id: "unusable-session" });
  await assert.rejects(() => new Account(f.client).createEmailSession("test@example.test", "test-password"), (error) => error.type === "session_persistence_failed");
  assert.equal(f.calls.length, 1);
});

test("a restricted storage implementation can retain a session for the current client without weakening the request", async (t) => {
  const f = fixture(t);
  globalThis.window = { get localStorage() { throw new Error("Storage blocked"); } };
  f.respond = ({ method }) => method === "POST" ? reply({ $id: "session" }, { [primary]: "memory-only" }) : reply({ $id: "viewer" });
  const account = new Account(f.client);
  await account.createEmailSession("test@example.test", "test-password");
  await account.get();
  assert.ok(f.calls.every((call) => call.credentials === "omit"));
  assert.deepEqual(JSON.parse(f.calls[1].headers.get("X-Fallback-Cookies")), { [primary]: "memory-only" });
});
