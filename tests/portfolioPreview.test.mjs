import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { thumbnail, previewReporter, watchFirstPhoto } from "../src/lib/portfolio.ts";

const original = "https://fra.cloud.appwrite.io/v1/storage/buckets/photos/files/abc-123/view?project=zero";
test("only public files from this project's bucket are resized", () => {
  for (const width of [640, 96]) {
    const resized = new URL(thumbnail(original, width, "photos", "zero"), "https://local.test");
    assert.equal(resized.pathname, "/_vercel/image");
    assert.equal(resized.searchParams.get("url"), original);
    assert.equal(resized.searchParams.get("w"), String(width));
  }
  for (const url of ["/icon.svg", original + "&token=secret", original.replace("photos", "other"),
    original.replace("zero", "other"), original.replace("fra.", "else."), original.replace("view", "download")]) {
    assert.equal(thumbnail(url, 640, "photos", "zero"), url);
  }
});

test("only the framed portfolio homepage starts the two public preloads", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const bootstrap = html.match(/<script>([\s\S]+?)<\/script>/)[1];
  for (const [framed, pathname, search, enabled] of [
    [true, "/", "?preview=portfolio", true], [false, "/", "?preview=portfolio", false],
    [true, "/explore", "?preview=portfolio", false], [true, "/", "", false],
  ]) {
    const window = {};
    window.top = framed ? {} : window;
    const links = [];
    const document = {documentElement:{dataset:{}}, createElement:()=>({}), head:{append:link=>links.push(link)}};
    runInNewContext(bootstrap, { window, location:{pathname,search}, document, URLSearchParams });
    assert.equal(Boolean(document.documentElement.inert), enabled);
    assert.deepEqual(links.map(link=>link.href), enabled ? ["/api/portfolio?view=posts","/api/portfolio?view=people"] : []);
  }
});

const request = { type: "portfolio-preview-request", project: "zeronet" };
const origin = "https://changjianxiong.com";

function host(local = false) {
  const messages = [];
  const parent = { postMessage: (data, target) => messages.push({ data, target }) };
  const frame = {
    parent,
    location: { origin: local ? "http://127.0.0.1:4331" : "https://zeronet.vercel.app", pathname: "/" },
    addEventListener(key, listener) { assert.equal(key, "message"); this.receive = listener; },
  };
  const report = previewReporter(frame, local);
  return { frame, messages, report, ask: (overrides = {}) =>
    frame.receive({ data: request, origin, source: parent, ...overrides }) };
}

test("the actual parent and matching project can request first media readiness before or after it loads", () => {
  const { ask, report, messages } = host();
  ask({ origin: "https://changjianxiong.com.invalid" });
  ask({ origin: "http://127.0.0.1:4321" });
  ask({ data: { ...request, project: "crwn" } });
  ask({ source: {} });
  ask({ data: null });
  report("ready");
  assert.deepEqual(messages, []);
  ask();
  assert.deepEqual(messages, [{ data: { type: "portfolio-preview-ready", project: "zeronet", path: "/" }, target: origin }]);
  const early = host();
  early.ask({ origin: "https://www.changjianxiong.com" });
  assert.deepEqual(early.messages, []);
  early.report("error");
  assert.equal(early.messages[0].target, "https://www.changjianxiong.com");
  assert.equal(early.messages[0].data.type, "portfolio-preview-error");
  const local = host(true);
  local.ask({ origin: "http://127.0.0.1:4321" });
  local.report("ready");
  assert.equal(local.messages.length, 1);
});

test("a pending image or failed thumbnail cannot light up LIVE before the original image loads", async () => {
  const image = Object.assign(new EventTarget(), { complete: false, naturalWidth: 0 });
  const statuses = [];
  const { clearTimeout, setTimeout } = globalThis;
  globalThis.window = { clearTimeout, setTimeout };
  try {
    const stop = watchFirstPhoto(image, status => statuses.push(status));
    assert.equal(image.loading, "eager");
    image.complete = true;
    image.dispatchEvent(new Event("error"));
    // FeedImage switches to the original in the same event.
    image.complete = false;
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(statuses, []);
    image.complete = true;
    image.naturalWidth = 640;
    image.dispatchEvent(new Event("load"));
    assert.deepEqual(statuses, ["ready"]);
    stop();
    image.dispatchEvent(new Event("load"));
    assert.deepEqual(statuses, ["ready"]);
  } finally {
    delete globalThis.window;
  }
});

test("cached media must have pixels before the host receives a ready message", () => {
  for (const naturalWidth of [0, 640]) {
    const { ask, messages, report } = host();
    ask();
    const image = Object.assign(new EventTarget(), { complete: true, naturalWidth });
    watchFirstPhoto(image, report);
    assert.equal(messages[0].data.type, naturalWidth ? "portfolio-preview-ready" : "portfolio-preview-error");
  }
});
