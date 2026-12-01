import assert from "node:assert/strict";
import test from "node:test";
import {
  getPostMedia, validateMediaFiles, prepareVideo, MediaValidationError,
  MAX_IMAGES, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, MAX_VIDEO_SECONDS,
} from "../src/lib/postMedia.ts";

const image = (name = "photo.jpg", size = 1, type = "image/jpeg") =>
  new File([new Uint8Array(size)], name, { type });
const video = (name = "clip.mp4", size = 1, type = "video/mp4") =>
  new File([new Uint8Array(size)], name, { type });
const oldPost = {
  imageId: "old-image",
  imageUrl: "https://example.test/storage/old-image/view",
};

test("published single-image posts remain readable without a media field", () => {
  assert.deepEqual(getPostMedia(oldPost), [{
    type: "image", fileId: "old-image", url: oldPost.imageUrl, mimeType: "image/jpeg",
  }]);
  assert.equal(getPostMedia({ ...oldPost, imageUrl: new URL(oldPost.imageUrl) })[0].url, oldPost.imageUrl);
  for (const media of [null, undefined, "{broken JSON", "null", "{}", "[]", []]) {
    assert.equal(getPostMedia({ ...oldPost, media })[0].fileId, "old-image");
  }
  assert.deepEqual(getPostMedia(null), []);
  assert.deepEqual(getPostMedia(undefined), []);
  assert.deepEqual(getPostMedia({}), []);
});

test("JSON media preserves selected image order and video metadata while excluding unknown fields", () => {
  const photos = [
    { type: "image", fileId: "second", url: "https://example.test/second.webp", mimeType: "image/webp" },
    { type: "image", fileId: "first", url: "https://example.test/first.png", mimeType: "image/png" },
  ];
  assert.deepEqual(getPostMedia({ ...oldPost, media: JSON.stringify(photos) }), photos);
  const clip = {
    type: "video", fileId: "clip", url: "https://example.test/clip.mp4", mimeType: "video/mp4",
    posterId: "cover", posterUrl: "https://example.test/cover.jpg", duration: 12.5,
  };
  assert.deepEqual(getPostMedia({ media: [{ ...clip, unexpected: "discard this" }] }), [clip]);
});

test("media readers reject executable or local-file URLs, including unsafe covers and legacy URLs", () => {
  const disallowed = ["javascript:alert(1)", "data:image/svg+xml,<svg onload='alert(1)'/>", "file:///etc/passwd", "vbscript:msgbox(1)"];
  for (const url of disallowed) {
    assert.deepEqual(getPostMedia({ imageId: "legacy", imageUrl: url }), []);
    assert.deepEqual(getPostMedia({ media: [{ type: "image", fileId: "image", url }] }), []);
    const result = getPostMedia({ media: [{ type: "video", fileId: "clip", url: "https://example.test/clip.mp4", posterUrl: url }] });
    assert.equal(result.length, 1);
    assert.equal(result[0].posterUrl, undefined);
  }
  for (const url of ["https://example.test/photo.jpg", "/assets/photo.jpg", "blob:https://zeronet.vercel.app/preview"]) {
    assert.equal(getPostMedia({ imageUrl: url })[0].url, url);
  }
});

test("malformed media entries cannot break the feed or hide a valid legacy image", () => {
  const invalid = [null, "not media", 42, {},
    { type: "audio", fileId: "unsupported", url: "https://example.test/audio.mp3" },
    { type: "image", fileId: 3, url: "https://example.test/photo.jpg" }];
  assert.deepEqual(getPostMedia({ ...oldPost, media: invalid }), getPostMedia(oldPost));
  const safe = { type: "image", fileId: "ok", url: "https://example.test/ok.jpg", mimeType: "image/jpeg" };
  assert.deepEqual(getPostMedia({ media: [null, safe] }), [safe]);
  assert.equal(getPostMedia({ media: Array.from({ length: MAX_IMAGES + 2 }, () => safe) }).length, MAX_IMAGES);
  const result = getPostMedia({ media: [{ ...safe, duration: Infinity }] });
  assert.equal(result[0].duration, undefined);
});

test("file validation permits supported photo sets or one supported video", () => {
  assert.doesNotThrow(() => validateMediaFiles([])); // Editing text can retain published media.
  assert.doesNotThrow(() => validateMediaFiles([
    image(), image("photo.png", 1, "image/png"), image("photo.webp", 1, "image/webp"),
    image("photo.gif", 1, "image/gif"), image("fifth.jpg"), image("sixth.jpg"),
  ]));
  assert.doesNotThrow(() => validateMediaFiles([video()]));
  assert.doesNotThrow(() => validateMediaFiles([video("clip.webm", 1, "video/webm")]));
});

test("file validation rejects empty files, unsupported MIME, excessive photos and mixed media", () => {
  const invalid = [
    [image("empty.jpg", 0)], [video("empty.mp4", 0)],
    [image("fake.jpg", 1, "text/html")], [image("unknown.jpg", 1, "")],
    [video("clip.mov", 1, "video/quicktime")], [{}],
    Array.from({ length: MAX_IMAGES + 1 }, (_, index) => image(`${index}.jpg`)),
    [image(), video()], [video(), video("other.mp4")],
  ];
  for (const files of invalid) {
    assert.throws(() => validateMediaFiles(files), (error) => {
      assert.ok(error instanceof MediaValidationError);
      assert.equal(error.name, "MediaValidationError");
      assert.ok(error.message.length > 0);
      return true;
    });
  }
});

test("photo and video byte limits allow the exact limit and reject the next byte", () => {
  assert.doesNotThrow(() => validateMediaFiles([image("limit.jpg", MAX_IMAGE_BYTES)]));
  assert.throws(() => validateMediaFiles([image("large.jpg", MAX_IMAGE_BYTES + 1)]), MediaValidationError);
  assert.doesNotThrow(() => validateMediaFiles([video("limit.mp4", MAX_VIDEO_BYTES)]));
  assert.throws(() => validateMediaFiles([video("large.mp4", MAX_VIDEO_BYTES + 1)]), MediaValidationError);
});

function videoEnvironment(t, { duration = 12, cover = new Blob(["cover bytes"], { type: "image/jpeg" }) } = {}) {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const revoked = [];
  let loaded = 0;
  let cleared = false;
  const fakeVideo = {
    duration, videoWidth: 1920, videoHeight: 1080, readyState: 2, currentTime: 0,
    removeAttribute(name) { if (name === "src") cleared = true; },
    load() { loaded++; },
  };
  const canvas = {
    width: 0, height: 0,
    getContext: () => ({ drawImage() {} }),
    toBlob: (callback) => callback(cover),
  };
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { createElement: (tag) => tag === "video" ? fakeVideo : canvas },
  });
  t.after(() => {
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else delete globalThis.document;
  });
  t.mock.method(URL, "createObjectURL", () => "blob:https://zeronet.vercel.app/clip");
  t.mock.method(URL, "revokeObjectURL", (url) => revoked.push(url));
  return {
    video: fakeVideo, canvas,
    assertCleaned() {
      assert.deepEqual(revoked, ["blob:https://zeronet.vercel.app/clip"]);
      assert.equal(cleared, true);
      assert.equal(loaded, 2);
      assert.equal(fakeVideo.onloadedmetadata, null);
      assert.equal(fakeVideo.onloadeddata, null);
      assert.equal(fakeVideo.onseeked, null);
      assert.equal(fakeVideo.onerror, null);
    },
  };
}

test("video preparation extracts a JPEG cover and releases temporary media resources", async (t) => {
  const environment = videoEnvironment(t, { duration: MAX_VIDEO_SECONDS });
  const promise = prepareVideo(video());
  environment.video.onloadedmetadata();
  environment.video.onseeked();
  const result = await promise;
  assert.equal(result.duration, MAX_VIDEO_SECONDS);
  assert.equal(result.poster.type, "image/jpeg");
  assert.equal(await result.poster.text(), "cover bytes");
  assert.equal(environment.canvas.width, 1280);
  assert.equal(environment.canvas.height, 720);
  environment.assertCleaned();
});

test("an overlong video is rejected before publication and its temporary URL is released", async (t) => {
  const environment = videoEnvironment(t, { duration: MAX_VIDEO_SECONDS + 1 });
  const promise = prepareVideo(video());
  const rejection = assert.rejects(promise, (error) => error instanceof MediaValidationError && /seconds or shorter/.test(error.message));
  environment.video.onloadedmetadata();
  await rejection;
  environment.assertCleaned();
});

test("cover extraction failure is explicit and does not retain decoding resources", async (t) => {
  const environment = videoEnvironment(t, { cover: null });
  const promise = prepareVideo(video());
  const rejection = assert.rejects(promise, (error) => error instanceof MediaValidationError && /cover/.test(error.message));
  environment.video.onloadedmetadata();
  environment.video.onseeked();
  await rejection;
  environment.assertCleaned();
});

test("a stalled video decoder times out and releases resources instead of hanging publication", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const environment = videoEnvironment(t);
  const promise = prepareVideo(video());
  const rejection = assert.rejects(promise, MediaValidationError);
  t.mock.timers.tick(20_000);
  await rejection;
  environment.assertCleaned();
});
