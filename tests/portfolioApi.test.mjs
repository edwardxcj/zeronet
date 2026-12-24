import assert from "node:assert/strict";
import test from "node:test";
import api from "../api/portfolio.js";

const profile = { $id: "user", name: "Ada", username: "ada", imageUrl: "", email: "private" };
const post = {
  $id: "post", $createdAt: "", $updatedAt: "", caption: "", imageId: "", imageUrl: "",
  media: null, tags: [], creator: profile, privateField: true,
};
const request = (search, method = "GET") => api.fetch(new Request("https://example.org/api/portfolio?" + search, {
  method, headers: { Cookie: "session=private", Authorization: "private", "X-Appwrite-Key": "private" },
}));
const completed = (documents) => Response.json({
  status: "completed", responseStatusCode: 200,
  responseBody: JSON.stringify({ documents, total: 21, nextCursor: "more", debug: "private" }),
});

function upstream(t, reply) {
  const old = process.env;
  process.env = { ...old, VITE_APPWRITE_URL: "https://cloud.appwrite.io/v1/", VITE_APPWRITE_PROJECT_ID: "project" };
  t.after(() => { process.env = old; });
  return t.mock.method(globalThis, "fetch", reply);
}

test("only anonymous, newest public posts with creators can enter the shared cache", async (t) => {
  const stub = upstream(t, () => completed([
    { ...post, creator: null }, post, { ...post, $id: "second" }, { ...post, $id: "third" },
  ]));
  const response = await request("view=posts");
  const [url, init] = stub.mock.calls[0].arguments;
  assert.equal(url, "https://fra.cloud.appwrite.io/v1/functions/zeronet-follows/executions");
  assert.deepEqual(JSON.parse(JSON.parse(init.body).body), { action: "publicPosts", order: "created" });
  assert.equal(init.credentials, "omit");
  assert.equal(init.redirect, "error");
  assert.ok(init.signal instanceof AbortSignal);
  assert.doesNotMatch(JSON.stringify(init), /private/);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Vercel-CDN-Cache-Control"), /s-maxage=20, stale-while-revalidate=20/);
  assert.equal(response.headers.get("Cache-Control"), "public, max-age=10");
  const page = await response.json();
  assert.deepEqual(page.documents.map((item) => item.$id), ["post", "second"]);
  assert.equal(page.nextCursor, null);
  assert.equal(page.total, 21);
  assert.doesNotMatch(JSON.stringify(page), /private/);
});

test("creator preview requests a fixed public list and strips extra fields", async (t) => {
  const stub = upstream(t, () => completed(Array(4).fill(profile)));
  const response = await request("view=people");
  assert.deepEqual(JSON.parse(JSON.parse(stub.mock.calls[0].arguments[1].body).body),
    { action: "publicPeople", limit: 3 });
  const page = await response.json();
  assert.equal(page.documents.length, 3);
  assert.doesNotMatch(JSON.stringify(page), /private/);
});

test("unrecognized requests or invalid configuration never trigger upstream calls", async (t) => {
  const stub = upstream(t, () => completed([]));
  for (const query of ["", "view=account", "view=posts&view=people", "view=posts&cursor=x"]) {
    assert.equal((await request(query)).status, 400);
  }
  assert.equal((await request("view=people", "POST")).status, 405);
  process.env.VITE_APPWRITE_URL = "https://fra.cloud.appwrite.io.untrusted.example/v1";
  assert.equal((await request("view=posts")).status, 503);
  assert.equal(stub.mock.callCount(), 0);
});

test("failed or invalid upstream data is never exposed or cached", async (t) => {
  const failures = [
    () => { throw new DOMException("timeout", "TimeoutError"); },
    () => new Response("private", { status: 401 }),
    () => Response.json({ status: "failed", responseStatusCode: 500, responseBody: "private" }),
    () => completed([{ ...post, creator: { email: "private" } }]),
  ];
  let index = 0;
  upstream(t, () => failures[index++]());
  for (let i = 0; i < failures.length; i++) {
    const response = await request("view=posts");
    assert.equal(response.status, 502);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(response.headers.has("Vercel-CDN-Cache-Control"), false);
    assert.equal(await response.text(), "");
  }
});
