import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/publicHome.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
});
let fixtureId = 0;
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const flush = async () => { for (let index = 0; index < 8; index++) await Promise.resolve(); };
const parse = (value) => {
  if (!value || typeof value.value !== "string") throw new Error("Invalid data");
  return { value: value.value };
};

async function fixture(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  const values = new Map();
  const localStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const window = { location: { pathname: "/", origin: "https://zeronet.vercel.app" }, localStorage };
  Object.defineProperty(globalThis, "window", { configurable: true, value: window });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else delete globalThis.window;
  });
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 100_000 });
  const mod = await import(`data:text/javascript;base64,${Buffer.from(outputText + `\n// fixture ${fixtureId++}`).toString("base64")}`);
  return { ...mod, window, values, localStorage };
}

test("fresh head bootstrap wins without duplicate cache or direct requests and strips unknown fields", async (t) => {
  const f = await fixture(t);
  f.window.__ZERONET_HOME__ = { posts: { startedAt: Date.now() - 100, promise: Promise.resolve({ value: "head", private: true }) } };
  const fetch = t.mock.method(globalThis, "fetch", () => { throw new Error("Unexpected fetch"); });
  let fallback = 0;
  assert.deepEqual(await f.readPublicHome("posts", parse, async () => { fallback++; return { value: "direct" }; }), { value: "head" });
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(fallback, 0);
  assert.equal(f.window.__ZERONET_HOME__.posts, undefined);
  t.mock.timers.tick(2000);
  await flush();
  assert.equal(fallback, 0);
});

test("expired, future and non-home bootstrap entries cannot replace the current public cache response", async (t) => {
  const f = await fixture(t);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    calls++;
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(init.headers, undefined);
    return Response.json({ value: "cache" });
  });
  for (const [age, pathname] of [[5001, "/"], [-100, "/"], [100, "/explore"]]) {
    f.window.location.pathname = pathname;
    f.window.__ZERONET_HOME__ = { posts: { startedAt: Date.now() - age, promise: Promise.resolve({ value: "stale head" }) } };
    assert.deepEqual(await f.readPublicHome("posts", parse, async () => { throw new Error("Unexpected fallback"); }), { value: "cache" });
  }
  assert.equal(calls, 3);
});

test("HTTP errors, rejected bootstrap and invalid cache JSON immediately use the direct reader", async (t) => {
  const f = await fixture(t);
  const cacheReplies = [() => new Response(null, { status: 404 }), () => Response.json({ private: "unusable" }),
    () => { throw new Error("Unavailable cache"); }];
  let index = 0, fallbackCalls = 0;
  t.mock.method(globalThis, "fetch", async () => cacheReplies[index++]());
  for (let run = 0; run < cacheReplies.length; run++) {
    assert.deepEqual(await f.readPublicHome("people", parse, async () => { fallbackCalls++; return { value: "direct" }; }), { value: "direct" });
  }
  f.window.__ZERONET_HOME__ = { people: { startedAt: Date.now(), promise: Promise.reject(new Error("Head failed")) } };
  assert.deepEqual(await f.readPublicHome("people", parse, async () => { fallbackCalls++; return { value: "direct" }; }), { value: "direct" });
  assert.equal(fallbackCalls, 4);
});

test("a slow cache starts one hedged direct read at 600 ms from the head request, not from bundle readiness", async (t) => {
  const f = await fixture(t);
  const head = deferred();
  f.window.__ZERONET_HOME__ = { posts: { startedAt: Date.now() - 450, promise: head.promise } };
  let fallbackCalls = 0;
  const result = f.readPublicHome("posts", parse, async () => { fallbackCalls++; return { value: "direct" }; });
  t.mock.timers.tick(149); await flush();
  assert.equal(fallbackCalls, 0);
  t.mock.timers.tick(1); await flush();
  assert.deepEqual(await result, { value: "direct" });
  assert.equal(fallbackCalls, 1);
  head.resolve({ value: "late cache" }); await flush();
  assert.equal(fallbackCalls, 1);
});

test("a valid cache can still win after the hedge fails, while two failures preserve the direct error", async (t) => {
  const f = await fixture(t);
  const cache = deferred();
  t.mock.method(globalThis, "fetch", () => cache.promise);
  const directError = new Error("Direct unavailable");
  const result = f.readPublicHome("posts", parse, async () => { throw directError; });
  t.mock.timers.tick(600); await flush();
  cache.resolve(Response.json({ value: "cache" }));
  assert.deepEqual(await result, { value: "cache" });

  f.window.__ZERONET_HOME__ = { posts: { startedAt: Date.now(), promise: new Promise(() => {}) } };
  const failed = f.readPublicHome("posts", parse, async () => { throw directError; });
  const rejection = assert.rejects(failed, (error) => error === directError);
  t.mock.timers.tick(1500); await flush();
  await rejection;
});

test("public writes bypass cached and head data across reloads and expire after the maximum CDN age", async (t) => {
  const f = await fixture(t);
  f.window.__ZERONET_HOME__ = { posts: { startedAt: Date.now(), promise: Promise.resolve({ value: "old" }) } };
  f.values.set("other-preference", "keep");
  f.markPublicHomeDirty();
  assert.equal(f.window.__ZERONET_HOME__, undefined);
  assert.equal(f.values.get("other-preference"), "keep");
  assert.equal(Number(f.values.get(f.PUBLIC_HOME_DIRTY_KEY)), Date.now() + 40_000);
  let fetchCalls = 0, fallbackCalls = 0;
  t.mock.method(globalThis, "fetch", async () => { fetchCalls++; return Response.json({ value: "cache" }); });
  const reload = await import(`data:text/javascript;base64,${Buffer.from(outputText + `\n// reload ${fixtureId++}`).toString("base64")}`);
  assert.deepEqual(await reload.readPublicHome("posts", parse, async () => { fallbackCalls++; return { value: "new post" }; }), { value: "new post" });
  assert.equal(fetchCalls, 0);
  assert.equal(fallbackCalls, 1);
  t.mock.timers.tick(40_001);
  assert.deepEqual(await reload.readPublicHome("posts", parse, async () => { throw new Error("Unexpected direct read"); }), { value: "cache" });
  assert.equal(fetchCalls, 1);
});

test("an in-flight cache result cannot overwrite a write or a dirty marker from another tab", async (t) => {
  const f = await fixture(t);
  const pending = [];
  t.mock.method(globalThis, "fetch", () => {
    const request = deferred(); pending.push(request); return request.promise;
  });
  let fallbackCalls = 0;
  const fallback = async () => { fallbackCalls++; return { value: "after write" }; };
  const first = f.readPublicHome("posts", parse, fallback);
  f.markPublicHomeDirty();
  pending[0].resolve(Response.json({ value: "before write" }));
  assert.deepEqual(await first, { value: "after write" });

  t.mock.timers.tick(40_001);
  const second = f.readPublicHome("posts", parse, fallback);
  f.values.set(f.PUBLIC_HOME_DIRTY_KEY, String(Date.now() + 20_000));
  pending[1].resolve(Response.json({ value: "old from cache" }));
  assert.deepEqual(await second, { value: "after write" });
  assert.equal(fallbackCalls, 2);
});

test("blocked storage retains the current tab's write bypass and unbounded timestamps cannot pin bypass forever", async (t) => {
  const f = await fixture(t);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; return Response.json({ value: "cache" }); });
  f.values.set(f.PUBLIC_HOME_DIRTY_KEY, String(Date.now() + 86_400_000));
  assert.deepEqual(await f.readPublicHome("posts", parse, async () => { throw new Error("Invalid future marker"); }), { value: "cache" });
  Object.defineProperty(f.window, "localStorage", { get() { throw new Error("Storage blocked"); } });
  f.markPublicHomeDirty();
  assert.deepEqual(await f.readPublicHome("posts", parse, async () => ({ value: "direct" })), { value: "direct" });
  assert.equal(calls, 1);
});

test("a direct hedge interrupted by a public write discards the old value and reads once more", async (t) => {
  const f = await fixture(t);
  f.window.__ZERONET_HOME__ = { posts: { startedAt: Date.now(), promise: new Promise(() => {}) } };
  const old = deferred();
  let directCalls = 0;
  const result = f.readPublicHome("posts", parse, () => {
    directCalls++;
    return directCalls === 1 ? old.promise : Promise.resolve({ value: "new post" });
  });
  t.mock.timers.tick(600); await flush();
  assert.equal(directCalls, 1);
  f.markPublicHomeDirty();
  old.resolve({ value: "before post write" });
  assert.deepEqual(await result, { value: "new post" });
  assert.equal(directCalls, 2);
});

test("dirty bypass reads also guard a later cross-tab write and do not publish a superseded snapshot", async (t) => {
  const f = await fixture(t);
  f.markPublicHomeDirty();
  const old = deferred();
  let directCalls = 0;
  const result = f.readPublicHome("posts", parse, () => {
    directCalls++;
    return directCalls === 1 ? old.promise : Promise.resolve({ value: "fresh" });
  });
  t.mock.timers.tick(5);
  f.values.set(f.PUBLIC_HOME_DIRTY_KEY, String(Date.now() + 40_000));
  old.resolve({ value: "stale" });
  assert.deepEqual(await result, { value: "fresh" });
  assert.equal(directCalls, 2);
});

test("repeated writes during both direct attempts reject instead of returning stale data or looping", async (t) => {
  const f = await fixture(t);
  f.markPublicHomeDirty();
  let directCalls = 0;
  await assert.rejects(f.readPublicHome("posts", parse, async () => {
    directCalls++;
    f.markPublicHomeDirty();
    return { value: "superseded" };
  }), /content changed.*try again/i);
  assert.equal(directCalls, 2);
});

async function publicApiFixture(t, preview = false) {
  const f = { cache: [], direct: [] };
  const key = `__public_home_api_${fixtureId++}`;
  globalThis[key] = f;
  t.after(() => { delete globalThis[key]; });
  const module = (value) => `data:text/javascript;base64,${Buffer.from(value).toString("base64")}`;
  const direct = module(`const f=globalThis[${JSON.stringify(key)}];export async function executeAnonymous(request){f.direct.push(request);return {status:'completed',responseStatusCode:200,responseBody:JSON.stringify({documents:[],total:0,nextCursor:null})};}`);
  const home = module(`const f=globalThis[${JSON.stringify(key)}];export async function readPublicHome(view,parse){f.cache.push(view);return parse({documents:[],total:0,nextCursor:null});}`);
  const imports = {
    appwrite: module("export class AppwriteException extends Error {}"),
    zod: new URL("../node_modules/zod/lib/index.mjs", import.meta.url).href,
    "./config": module("export const appwriteConfig={url:'https://fra.cloud.appwrite.io/v1'};"),
    "./imageUrls": new URL("../src/lib/appwrite/imageUrls.ts", import.meta.url).href,
    "../portfolio": module(`export const portfolioPreview=${preview};`),
    "./anonymous": direct,
    "../publicHome": home,
  };
  const source = await readFile(new URL("../src/lib/appwrite/public.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  });
  const executable = outputText.replace(/from "([^"]+)"/g, (_match, name) => {
    assert.ok(imports[name], name); return `from ${JSON.stringify(imports[name])}`;
  });
  return { ...f, api: await import(module(executable)) };
}

test("only the normal created home first page and ten-person first page use the shared cache", async (t) => {
  const f = await publicApiFixture(t);
  await f.api.getPublicPosts({ order: "created" });
  await f.api.getPublicPeople(undefined, 10);
  assert.deepEqual(f.cache, ["posts", "people"]);
  for (const input of [{ order: "updated" }, { order: "created", cursor: "next" },
    { order: "created", creatorId: "creator" }, { order: "created", search: "cat" },
    { order: "created", cursor: "" }, { order: "created", creatorId: "" },
    { order: "created", search: "" }, {}]) {
    await f.api.getPublicPosts(input);
  }
  await f.api.getPublicPeople(undefined, 50);
  await f.api.getPublicPeople("next", 10);
  await f.api.getPublicPeople("", 10);
  await f.api.getPublicPeople();
  assert.equal(f.direct.length, 12);
  assert.deepEqual(f.cache, ["posts", "people"]);
});

test("portfolio preview keeps its existing restricted endpoint instead of the full home cache", async (t) => {
  const f = await publicApiFixture(t, true);
  const urls = [];
  const person = { $id: "creator", name: "Ada", username: "ada", imageUrl: "" };
  const post = { $id: "post", $createdAt: "", $updatedAt: "", caption: "", imageId: "", imageUrl: "", tags: [], creator: person };
  t.mock.method(globalThis, "fetch", async (url) => {
    urls.push(url);
    return Response.json({ documents: url.endsWith("posts")
      ? [post, { ...post, $id: "second" }, { ...post, $id: "third" }] : [person], total: 3, nextCursor: "more" });
  });
  const posts = await f.api.getPublicPosts({ order: "created" });
  assert.deepEqual(posts.documents.map((item) => item.$id), ["post", "second"]);
  assert.equal(posts.nextCursor, null);
  await f.api.getPublicPeople(undefined, 10);
  assert.deepEqual(urls, ["/api/portfolio?view=posts", "/api/portfolio?view=people"]);
  assert.equal(f.cache.length, 0);
  assert.equal(f.direct.length, 0);
});
