import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(
  new URL("../src/lib/appwrite/imageUrls.ts", import.meta.url),
  "utf8"
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
  },
});
const { getFileViewUrl, normalizeImageUrls } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
);

const endpoint = "https://cloud.appwrite.io/v1";
const preview =
  `${endpoint}/storage/buckets/photos/files/old-photo/preview` +
  "?width=2000&height=2000&gravity=top&quality=100&project=zeronet";
const view =
  `${endpoint}/storage/buckets/photos/files/old-photo/view` +
  "?project=zeronet";

test("legacy previews become originals while project and access parameters survive", () => {
  const url = getFileViewUrl(
    preview +
      "&token=access%2Btoken%3D&custom=keep&width=300" +
      "&borderWidth=2&borderColor=fff&borderRadius=8&opacity=0.5" +
      "&rotation=90&background=000&output=webp",
    endpoint
  );

  assert.equal(
    url,
    view + "&token=access%2Btoken%3D&custom=keep"
  );
});

test("only storage previews beneath the configured endpoint are converted", () => {
  const unchanged = [
    preview.replace("cloud.appwrite.io", "other.cloud.appwrite.io"),
    preview.replace("https:", "http:"),
    preview.replace("/v1/", "/v10/"),
    preview.replace("/v1/storage/", "/v1/other/storage/"),
    preview.replace("/preview?", "/preview/extra?"),
    preview.replace("/buckets/photos/", "/buckets//"),
    `${endpoint}/avatars/initials?name=Zero&project=zeronet`,
  ];

  for (const url of unchanged) {
    assert.equal(getFileViewUrl(url, endpoint), url);
  }
  assert.equal(getFileViewUrl(preview, endpoint + "/"), view);
  assert.equal(
    getFileViewUrl(preview.replace("/v1/", "/api/v1/"),
      "https://cloud.appwrite.io/api/v1"),
    view.replace("/v1/", "/api/v1/")
  );
});

test("existing view URLs, other image sources, and invalid input remain unchanged", () => {
  const unchanged = [
    view,
    "/assets/icons/profile-placeholder.svg",
    "/v1/storage/buckets/photos/files/old-photo/preview?project=zeronet",
    "blob:https://zeronet.vercel.app/selected-file",
    "data:image/png;base64,aW1hZ2U=",
    "https://images.example.com/photo.jpg?width=2000",
    "not a URL",
    "",
  ];

  for (const url of unchanged) {
    assert.equal(getFileViewUrl(url, endpoint), url);
  }
  assert.equal(getFileViewUrl(preview, "invalid endpoint"), preview);
});

test("all nested relationship images are normalized without changing other fields", () => {
  const input = {
    total: 1,
    documents: [{
      $id: "user-1",
      imageUrl: preview,
      caption: preview,
      creator: { imageUrl: preview },
      posts: [{ imageUrl: preview, creator: { imageUrl: preview } }],
      liked: [{ imageUrl: preview }],
      save: [{ post: { imageUrl: preview, creator: { imageUrl: preview } } }],
      optional: null,
    }],
  };
  const expected = {
    total: 1,
    documents: [{
      $id: "user-1",
      imageUrl: view,
      caption: preview,
      creator: { imageUrl: view },
      posts: [{ imageUrl: view, creator: { imageUrl: view } }],
      liked: [{ imageUrl: view }],
      save: [{ post: { imageUrl: view, creator: { imageUrl: view } } }],
      optional: null,
    }],
  };

  assert.deepEqual(normalizeImageUrls(input, endpoint), expected);
});

test("normalization copies nested API data, preserves the input, and is idempotent", () => {
  const avatar = `${endpoint}/avatars/initials?name=Zero&project=zeronet`;
  const nested = Object.freeze({ imageUrl: preview, untouched: avatar });
  const input = Object.freeze({
    imageUrl: avatar,
    posts: Object.freeze([nested]),
    omitted: undefined,
    optional: null,
    enabled: false,
  });
  const output = normalizeImageUrls(input, endpoint);

  assert.equal(input.posts[0].imageUrl, preview);
  assert.notEqual(output, input);
  assert.notEqual(output.posts, input.posts);
  assert.notEqual(output.posts[0], nested);
  assert.equal(output.posts[0].imageUrl, view);
  assert.equal(output.imageUrl, avatar);
  assert.equal(output.posts[0].untouched, avatar);
  assert.equal(output.omitted, undefined);
  assert.equal(output.optional, null);
  assert.equal(output.enabled, false);
  assert.deepEqual(normalizeImageUrls(output, endpoint), output);
});

test("the verified legacy cloud asset host migrates to fra for files and avatars only", () => {
  const regional = "https://fra.cloud.appwrite.io/v1";
  assert.equal(getFileViewUrl(preview + "&token=keep%2Bme", regional),
    view.replace(endpoint, regional) + "&token=keep%2Bme");
  assert.equal(getFileViewUrl(view, regional), view.replace(endpoint, regional));
  const avatar = `${endpoint}/avatars/initials?name=Zero%20Net&project=p&width=80`;
  assert.equal(getFileViewUrl(avatar, regional), avatar.replace(endpoint, regional));
  const download = `${endpoint}/storage/buckets/photos/files/clip/download?project=p#clip`;
  assert.equal(getFileViewUrl(download, regional), download.replace(endpoint, regional));
  for (const url of [
    preview.replace("https:", "http:"), preview.replace("cloud.appwrite.io", "cloud.appwrite.io.example.test"),
    preview.replace("cloud.appwrite.io", "other.cloud.appwrite.io"), preview.replace("/v1/", "/v10/"),
    `${endpoint}/account?project=p`, `${endpoint}/storage/buckets/photos/files/clip`,
    avatar.replace("cloud.appwrite.io", "custom.example.test"),
    preview.replace("https://", "https://user:password@"),
  ]) assert.equal(getFileViewUrl(url, regional), url);
  assert.equal(getFileViewUrl(preview, "https://custom.example.test/v1"), preview);
  assert.equal(getFileViewUrl(avatar, "https://other.cloud.appwrite.io/v1"), avatar);
});

test("nested video, cover and multi-image JSON URLs migrate without changing content or metadata", () => {
  const regional = "https://fra.cloud.appwrite.io/v1";
  const media = [
    { type: "video", fileId: "clip", url: `${endpoint}/storage/buckets/photos/files/clip/view?project=p`,
      posterId: "cover", posterUrl: preview, mimeType: "video/mp4", duration: 12, caption: preview, extra: { url: preview } },
    { type: "image", fileId: "photo", url: preview, mimeType: "image/jpeg", extra: true },
    { type: "image", fileId: "external", url: "https://custom.example.test/photo.jpg", mimeType: "image/jpeg" },
  ];
  const input = { caption: preview, creator: { imageUrl: `${endpoint}/avatars/initials?name=A&project=p` },
    posts: [{ media: JSON.stringify(media), imageUrl: preview }],
    save: [{ post: { media, imageUrl: view } }], unrelatedUrl: preview };
  const before = structuredClone(input);
  const output = normalizeImageUrls(input, regional);
  const parsed = JSON.parse(output.posts[0].media);
  assert.equal(parsed[0].url, media[0].url.replace(endpoint, regional));
  assert.equal(parsed[0].posterUrl, view.replace(endpoint, regional));
  assert.equal(parsed[1].url, view.replace(endpoint, regional));
  assert.equal(parsed[2].url, media[2].url);
  assert.equal(parsed[0].caption, preview);
  assert.deepEqual(parsed[0].extra, { url: preview });
  assert.equal(parsed[0].duration, 12);
  assert.equal(parsed[0].posterId, "cover");
  assert.equal(parsed[0].mimeType, "video/mp4");
  assert.deepEqual(output.save[0].post.media, parsed);
  assert.equal(output.caption, preview);
  assert.equal(output.unrelatedUrl, preview);
  assert.equal(output.creator.imageUrl, `${regional}/avatars/initials?name=A&project=p`);
  assert.deepEqual(input, before);
  assert.deepEqual(normalizeImageUrls(output, regional), output);
});

test("invalid or unchanged media preserves the exact stored value, including JSON whitespace", () => {
  const regional = "https://fra.cloud.appwrite.io/v1";
  for (const media of ["{broken JSON", "null", "{}", "42", JSON.stringify([{ type: "unknown", fileId: "x", url: preview }]),
    '  [ { "type":"image", "fileId":"external", "url":"https://custom.example.test/photo.png" } ]  ']) {
    assert.equal(normalizeImageUrls({ media }, regional).media, media);
  }
});
