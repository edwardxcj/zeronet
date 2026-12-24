import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import test from "node:test";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const script = html.match(/<script>([\s\S]+?)<\/script>/)[1];
const now = 100_000;
function fixture({ desktop = true, pathname = "/", search = "", framed = false,
  dirtyUntil = null, storageError = false, failure = "" } = {}) {
  const requests = [], links = [];
  const window = { matchMedia: () => ({ matches: desktop }), localStorage: { getItem() {
    if (storageError) throw new Error("Storage disabled");
    return dirtyUntil;
  } } };
  window.top = framed ? {} : window;
  const document = { documentElement: { dataset: {} }, createElement: () => ({}), head: { append: link => links.push(link) } };
  runInNewContext(script, { window, document, location: { pathname, search }, URLSearchParams,
    Date: { now: () => now }, AbortSignal,
    fetch: async (url, options) => {
      requests.push({ url, options });
      if (failure === "network") throw new TypeError("Network unavailable");
      return { ok: failure !== "http", json: async () => {
        if (failure === "json") throw new SyntaxError("Invalid JSON");
        return { view: url.endsWith("posts") ? "posts" : "people" };
      } };
    },
  });
  return { requests, links, window, document };
}

test("the normal homepage starts anonymous public requests before the app module", async () => {
  const f = fixture();
  assert.deepEqual(f.requests.map(r => r.url), ["/api/home?view=posts", "/api/home?view=people"]);
  for (const { options } of f.requests) {
    assert.equal(options.credentials, "omit");
    assert.equal(options.headers, undefined);
    assert.ok(options.signal instanceof AbortSignal);
  }
  assert.equal(f.window.__ZERONET_HOME__.posts.startedAt, now);
  assert.deepEqual(await f.window.__ZERONET_HOME__.posts.promise, { view: "posts" });
  assert.ok(html.indexOf("window.__ZERONET_HOME__") < html.indexOf('src="/src/main.tsx"'));
  assert.equal(f.document.documentElement.inert, undefined);
});

test("mobile skips creator prefetch, non-home routes skip bootstrap, and portfolio retains its own preview", () => {
  assert.deepEqual(fixture({ desktop: false }).requests.map(r => r.url), ["/api/home?view=posts"]);
  for (const pathname of ["/posts/post-1", "/profile/creator", "/create-post", "/reset-password"]) {
    assert.equal(fixture({ pathname }).requests.length, 0);
  }
  const portfolio = fixture({ framed: true, search: "?preview=portfolio" });
  assert.equal(portfolio.requests.length, 0);
  assert.deepEqual(portfolio.links.map(link => link.href), ["/api/portfolio?view=posts", "/api/portfolio?view=people"]);
  assert.equal(portfolio.document.documentElement.dataset.portfolio, "true");
  assert.equal(portfolio.document.documentElement.inert, true);
});

test("a recent write suppresses cached bootstrap after reload, while invalid timestamps cannot disable it permanently", () => {
  assert.equal(fixture({ dirtyUntil: String(now + 39_000) }).requests.length, 0);
  for (const dirtyUntil of [null, "garbage", "Infinity", String(now - 1), String(now + 40_001)]) {
    assert.equal(fixture({ dirtyUntil }).requests.length, 2);
  }
  assert.equal(fixture({ storageError: true }).requests.length, 2);
});

test("failed bootstrap requests resolve safely for the existing reader to recover", async () => {
  for (const failure of ["network", "http", "json"]) {
    const f = fixture({ failure });
    assert.equal(await f.window.__ZERONET_HOME__.posts.promise, null);
    assert.equal(await f.window.__ZERONET_HOME__.people.promise, null);
  }
});
