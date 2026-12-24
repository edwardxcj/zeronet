import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { thumbnail } from "../src/lib/portfolio.ts";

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
