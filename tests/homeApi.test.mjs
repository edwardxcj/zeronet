import assert from "node:assert/strict";
import test from "node:test";
import api from "../api/home.js";

const profile = {
  $id: "creator", name: "Ada", username: "ada", imageUrl: "https://example.test/avatar.jpg",
  email: "PRIVATE_EMAIL", accountId: "PRIVATE_ACCOUNT", save: ["PRIVATE_SAVE"],
};
const post = {
  $id: "post", $createdAt: "2026-01-01", $updatedAt: "2026-01-01", caption: "A public post",
  imageId: "image", imageUrl: "https://example.test/image.jpg", media: null, tags: ["photo"],
  creator: profile, likes: ["reader"], permissions: ["PRIVATE_PERMISSION"], save: ["PRIVATE_SAVE"],
};
const request = (search = "view=posts", method = "GET") => api.fetch(new Request("https://zeronet.test/api/home?" + search, {
  method,
  headers: {
    Cookie: "PRIVATE_COOKIE", Authorization: "PRIVATE_AUTHORIZATION", "X-Appwrite-Key": "PRIVATE_KEY",
    "X-Fallback-Cookies": "PRIVATE_FALLBACK", "X-Appwrite-JWT": "PRIVATE_JWT",
  },
}));
const completed = (documents, total = documents.length, nextCursor = null) => Response.json({
  status: "completed", responseStatusCode: 200,
  responseBody: JSON.stringify({ documents, total, nextCursor, accountId: "PRIVATE_ACCOUNT" }),
});
function upstream(t, reply) {
  const previous = process.env;
  process.env = { ...previous, VITE_APPWRITE_URL: "https://cloud.appwrite.io/v1/", VITE_APPWRITE_PROJECT_ID: "project" };
  t.after(() => { process.env = previous; });
  return t.mock.method(globalThis, "fetch", reply);
}

test("the cached home reader requests only fixed anonymous posts and retains all rows plus the server cursor", async (t) => {
  const documents = Array.from({ length: 20 }, (_, index) => ({ ...post, $id: `post-${index}` }));
  // A public row whose creator disappeared must not change server pagination.
  documents[0].creator = null;
  const stub = upstream(t, () => completed(documents, 51, "server-cursor"));
  const response = await request();
  const [url, init] = stub.mock.calls[0].arguments;
  assert.equal(url, "https://fra.cloud.appwrite.io/v1/functions/zeronet-follows/executions");
  assert.equal(init.method, "POST");
  assert.equal(init.credentials, "omit");
  assert.equal(init.redirect, "error");
  assert.ok(init.signal instanceof AbortSignal);
  assert.deepEqual(JSON.parse(JSON.parse(init.body).body), { action: "publicPosts", order: "created" });
  assert.doesNotMatch(JSON.stringify(init), /PRIVATE_/);
  const page = await response.json();
  assert.equal(response.status, 200);
  assert.equal(page.documents.length, 20);
  assert.equal(page.total, 51);
  assert.equal(page.nextCursor, "server-cursor");
  assert.equal(page.documents[0].creator, null);
  assert.doesNotMatch(JSON.stringify(page), /PRIVATE_/);
  assert.equal(response.headers.get("Cache-Control"), "public, max-age=0, must-revalidate");
  assert.equal(response.headers.get("Vercel-CDN-Cache-Control"), "public, s-maxage=15, stale-while-revalidate=15");
});

test("cached media JSON is rebuilt from explicit public fields, including videos and their posters", async (t) => {
  const media = JSON.stringify([
    { type: "image", fileId: "photo", url: "https://example.test/photo.jpg", mimeType: "image/jpeg", email: "PRIVATE_EMAIL", metadata: { token: "PRIVATE_TOKEN" } },
    { type: "video", fileId: "clip", url: "https://example.test/clip.mp4", mimeType: "video/mp4", posterId: "poster", posterUrl: "/poster.jpg", duration: 5, accountId: "PRIVATE_ACCOUNT", permissions: ["PRIVATE_PERMISSION"] },
  ]);
  upstream(t, () => completed([{ ...post, media }]));
  const response = await request();
  const page = await response.json();
  const items = JSON.parse(page.documents[0].media);
  assert.equal(items.length, 2);
  assert.deepEqual(Object.keys(items[0]), ["type", "fileId", "url", "mimeType"]);
  assert.equal(items[1].posterId, "poster");
  assert.equal(items[1].duration, 5);
  assert.doesNotMatch(JSON.stringify(page), /PRIVATE_/);
});

test("the creator view fixes its anonymous limit at ten and strips private profile relationships", async (t) => {
  const documents = Array.from({ length: 10 }, (_, index) => ({ ...profile, $id: `creator-${index}` }));
  const stub = upstream(t, () => completed(documents, 24, "people-cursor"));
  const response = await request("view=people");
  assert.deepEqual(JSON.parse(JSON.parse(stub.mock.calls[0].arguments[1].body).body), { action: "publicPeople", limit: 10 });
  const page = await response.json();
  assert.equal(page.documents.length, 10);
  assert.equal(page.nextCursor, "people-cursor");
  assert.equal(page.total, 24);
  assert.doesNotMatch(JSON.stringify(page), /PRIVATE_/);
});

test("unknown arguments, actions, methods or endpoint configuration never become an upstream proxy", async (t) => {
  const stub = upstream(t, () => completed([]));
  for (const query of ["", "view=account", "view=posts&view=people", "view=posts&cursor=x", "view=posts&action=listNotifications", "view=people&limit=100"]) {
    const response = await request(query);
    assert.equal(response.status, 400);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  }
  for (const method of ["POST", "PUT", "DELETE", "HEAD"]) assert.equal((await request("view=posts", method)).status, 405);
  process.env.VITE_APPWRITE_URL = "https://fra.cloud.appwrite.io.untrusted.test/v1";
  assert.equal((await request()).status, 503);
  process.env.VITE_APPWRITE_URL = "https://fra.cloud.appwrite.io/v1";
  process.env.VITE_APPWRITE_PROJECT_ID = "invalid/project";
  assert.equal((await request()).status, 503);
  assert.equal(stub.mock.callCount(), 0);
});

test("empty pages are valid and real cursors survive when a relation omitted a post", async (t) => {
  const replies = [completed([]), completed([post], 21, "omitted-last-row")];
  upstream(t, () => replies.shift());
  assert.deepEqual(await (await request()).json(), { documents: [], total: 0, nextCursor: null });
  const page = await (await request()).json();
  assert.equal(page.nextCursor, "omitted-last-row");
  assert.equal(page.documents[0].$id, "post");
});

test("upstream errors, invalid media and out-of-bounds pages never enter the cache or disclose errors", async (t) => {
  const failures = [
    () => { throw new DOMException("PRIVATE_TIMEOUT", "TimeoutError"); },
    () => new Response("PRIVATE_AUTH_ERROR", { status: 401 }),
    () => Response.json({ status: "failed", responseStatusCode: 500, responseBody: "PRIVATE_ERROR" }),
    () => completed([{ ...post, creator: { email: "PRIVATE_EMAIL" } }]),
    () => completed([{ ...post, media: "PRIVATE_INVALID_JSON" }]),
    () => completed([{ ...post, media: JSON.stringify([{ type: "image", fileId: "image", url: "javascript:PRIVATE_TOKEN", mimeType: "image/jpeg" }]) }]),
    () => completed([{ ...post, $id: "invalid/id" }]),
    () => completed(Array.from({ length: 21 }, (_, index) => ({ ...post, $id: `post-${index}` }))),
    () => completed([post, post]),
    () => completed([post], 0),
    () => completed([post], 1, "invalid/cursor"),
  ];
  let index = 0;
  upstream(t, () => failures[index++]());
  for (let i = 0; i < failures.length; i++) {
    const response = await request();
    assert.equal(response.status, 502);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(response.headers.has("Vercel-CDN-Cache-Control"), false);
    assert.equal(await response.text(), "");
  }
});
