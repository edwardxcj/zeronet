import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { postSaveErrorMessage } from "../src/lib/postErrors.ts";
import { MediaValidationError } from "../src/lib/postMedia.ts";
import { CreatePostValidation, PostValidation, ProfileValidation } from "../src/lib/validation/index.ts";

let fixtureId = 0;
async function loadPostApi(t, { storage = {}, databases = {}, prepareVideo } = {}) {
  const key = `__zeronet_post_upload_${fixtureId++}`;
  globalThis[key] = {
    appwriteConfig: { url: "https://example.test/v1", databaseId: "db", postCollectionId: "posts", storageId: "photos" },
    account: {}, avatars: {},
    storage: {
      getFileView: (_bucket, id) => new URL(`https://example.test/v1/storage/buckets/photos/files/${id}/view`),
      deleteFile: async () => undefined,
      ...storage,
    },
    databases: {
      getDocument: async (_db, _collection, id) => {
        if (id === "post-1") return { $id: id, imageId: "old-image", imageUrl: "https://example.test/old.jpg" };
        throw { code: 404, type: "document_not_found" };
      },
      ...databases,
    },
    prepareVideo,
  };
  t.after(() => { delete globalThis[key]; });
  const asModule = (source) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
  const configUrl = asModule(`export const {appwriteConfig,account,avatars,storage,databases}=globalThis[${JSON.stringify(key)}];`);
  const socialUrl = asModule('export function setPostLike(){throw new Error("Unexpected social mutation")}');
  const mediaUrl = prepareVideo && asModule(`
    export { getPostMedia, MediaValidationError, validateMediaFiles } from ${JSON.stringify(new URL("../src/lib/postMedia.ts", import.meta.url).href)};
    export const prepareVideo = globalThis[${JSON.stringify(key)}].prepareVideo;
  `);
  const apiUrl = new URL("../src/lib/appwrite/api.ts", import.meta.url);
  const source = await readFile(apiUrl, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  });
  const executable = outputText.replace(/from "([^"]+)"/g, (_match, specifier) => {
    if (specifier === "./config") return `from "${configUrl}"`;
    if (specifier === "./social") return `from "${socialUrl}"`;
    if (specifier === "../postMedia" && mediaUrl) return `from "${mediaUrl}"`;
    if (specifier === "appwrite") return `from "${new URL("../node_modules/appwrite/dist/esm/sdk.js", import.meta.url)}"`;
    if (!specifier.startsWith(".")) throw new Error(`Unexpected import ${specifier}`);
    return `from "${new URL(`${specifier}.ts`, apiUrl)}"`;
  });
  return import(asModule(executable));
}

test("create uses SDK 13's real fifth-argument progress and finishes with a separate database phase", async (t) => {
  const progress = [];
  const file = new File(["photo"], "photo.jpg", { type: "image/jpeg" });
  let document;
  const api = await loadPostApi(t, {
    storage: { createFile: async (bucket, _id, selected, permissions, onProgress) => {
      assert.equal(bucket, "photos");
      assert.equal(selected, file);
      assert.equal(permissions, undefined);
      assert.equal(typeof onProgress, "function");
      onProgress({ progress: 37.5 });
      return { $id: "image-1" };
    } },
    databases: { createDocument: async (_db, _collection, id, data) => {
      assert.deepEqual(progress.at(-1), { phase: "saving" });
      document = data;
      return { $id: id, ...data };
    } },
  });
  const post = await api.createPost({ userId: "person-1", caption: "A photo", location: "Sydney", tags: "art, night", file: [file], onProgress: (value) => progress.push(value) });
  assert.ok(post);
  assert.deepEqual(progress, [
    { phase: "uploading" }, { phase: "uploading", percent: 37.5 },
    { phase: "uploading", percent: 100 }, { phase: "saving" },
  ]);
  assert.equal(document.creator, "person-1");
  assert.equal(document.imageId, "image-1");
  assert.equal(JSON.parse(document.media)[0].fileId, "image-1");
  assert.deepEqual(document.tags, ["art", "night"]);
  assert.equal("onProgress" in document, false);
  assert.equal("likes" in document, false);
});

test("a small upload without SDK intermediate callbacks stays indeterminate until it really completes", async (t) => {
  const progress = [];
  const api = await loadPostApi(t, {
    storage: { createFile: async () => {
      assert.deepEqual(progress, [{ phase: "uploading" }]);
      return { $id: "small-image" };
    } },
  });
  await api.uploadFile(new File(["small"], "small.jpg"), (value) => progress.push(value));
  assert.deepEqual(progress, [{ phase: "uploading" }, { phase: "uploading", percent: 100 }]);
});

test("editing text keeps the published image and social relationships without an upload", async (t) => {
  const progress = [];
  const imageUrl = new URL("https://example.test/image.jpg");
  let data;
  const api = await loadPostApi(t, {
    storage: { createFile: async () => { assert.fail("Unchanged image must not upload"); } },
    databases: { updateDocument: async (_db, _collection, id, next) => {
      data = next;
      return { $id: id, imageId: "image-existing", imageUrl, ...next, likes: ["person-2"], save: [{ $id: "save-1" }] };
    } },
  });
  const updated = await api.updatePost({ postId: "post-1", caption: "Updated caption", location: "Perth", tags: "new", imageId: "image-existing", imageUrl, file: [], onProgress: (value) => progress.push(value) });
  assert.deepEqual(progress, [{ phase: "saving" }]);
  assert.equal("imageId" in data, false);
  assert.equal("imageUrl" in data, false);
  assert.equal("media" in data, false);
  assert.equal(updated.imageId, "image-existing");
  assert.equal("likes" in data, false);
  assert.equal("save" in data, false);
  assert.deepEqual(updated.likes, ["person-2"]);
});

test("upload failure never reports completion or writes a post", async (t) => {
  t.mock.method(console, "log", () => {});
  const progress = [];
  let writes = 0;
  const api = await loadPostApi(t, {
    storage: { createFile: async () => { throw new TypeError("Connection interrupted"); } },
    databases: { createDocument: async () => { writes++; } },
  });
  await assert.rejects(api.createPost({ userId: "person-1", caption: "Keep my draft", file: [new File(["photo"], "photo.jpg", { type: "image/jpeg" })], onProgress: (value) => progress.push(value) }), TypeError);
  assert.equal(writes, 0);
  assert.deepEqual(progress, [{ phase: "uploading" }]);
});

test("size-limit failures survive upload and post wrappers and show a safe actionable message", async (t) => {
  t.mock.method(console, "log", () => {});
  const error = { code: 400, type: "storage_invalid_file_size", message: "private bucket configuration" };
  const api = await loadPostApi(t, {
    storage: { createFile: async () => { throw error; } },
  });
  const file = new File(["photo"], "photo.jpg", { type: "image/jpeg" });
  for (const request of [
    () => api.uploadFile(file),
    () => api.createPost({ userId: "person-1", caption: "Keep my draft", file: [file] }),
    () => api.updatePost({ postId: "post-1", caption: "Keep my draft", imageId: "old-image", imageUrl: new URL("https://example.test/old.jpg"), file: [file] }),
  ]) {
    await assert.rejects(request(), (received) => received === error);
  }
  for (const action of ["Create", "Update"]) {
    assert.equal(postSaveErrorMessage(error, action), "This media exceeds the upload size limit. Choose a smaller file and try again. Your draft is still here.");
    assert.doesNotMatch(postSaveErrorMessage(error, action), /private|\d+\s*(mb|kb)/i);
  }
});

test("document write failures reject and unknown server details never reach the form message", async (t) => {
  t.mock.method(console, "log", () => {});
  const error = { code: 403, type: "general_unauthorized_scope", message: "secret internal server details" };
  const api = await loadPostApi(t, {
    storage: { createFile: async () => ({ $id: "new-image" }) },
    databases: {
      createDocument: async () => { throw error; },
      updateDocument: async () => { throw error; },
    },
  });
  await assert.rejects(api.createPost({ userId: "person-1", caption: "Draft", file: [new File(["photo"], "photo.jpg", { type: "image/jpeg" })] }), (received) => received === error);
  await assert.rejects(api.updatePost({ postId: "post-1", caption: "Draft", imageId: "old-image", imageUrl: new URL("https://example.test/old.jpg"), file: [] }), (received) => received === error);
  for (const value of [error, new TypeError("secret internal server details"), null, undefined]) {
    assert.match(postSaveErrorMessage(value, "Create"), /publish.*still here.*Try again/);
    assert.match(postSaveErrorMessage(value, "Update"), /save.*still here.*Try again/);
    assert.doesNotMatch(postSaveErrorMessage(value, "Create"), /secret|internal|server details/);
  }
});

const photo = (name = "photo.jpg", size = 4) => new File([new Uint8Array(size)], name, { type: "image/jpeg" });
const videoFile = () => new File([new Uint8Array(8)], "clip.mp4", { type: "video/mp4" });
const mediaItem = (id, extra = {}) => ({ type: "image", fileId: id,
  url: `https://example.test/v1/storage/buckets/photos/files/${id}/view`, mimeType: "image/jpeg", ...extra });
const oldMediaPost = () => {
  const media = [mediaItem("old-video", { type: "video", mimeType: "video/mp4", posterId: "old-cover",
    posterUrl: "https://example.test/old-cover.jpg", duration: 12 }), mediaItem("old-image")];
  return { $id: "post-1", imageId: "old-cover", imageUrl: "https://example.test/old-cover.jpg",
    media: JSON.stringify(media), likes: ["person-2"], save: [{ $id: "save-1" }] };
};

test("multiple photos upload sequentially in selection order with byte-weighted progress before a single post write", async (t) => {
  const files = [photo("first.jpg", 2), photo("second.jpg", 6), photo("third.jpg", 2)];
  const uploaded = [];
  const progress = [];
  let active = 0;
  let written;
  const api = await loadPostApi(t, {
    storage: { createFile: async (_bucket, id, file, _permissions, update) => {
      active++;
      assert.equal(active, 1, "Avoid parallel full-size media uploads");
      uploaded.push({ id, name: file.name });
      update({ progress: 50 });
      await new Promise(setImmediate);
      active--;
      return { $id: id };
    } },
    databases: { createDocument: async (_db, _collection, id, data) => {
      assert.equal(active, 0);
      assert.equal(uploaded.length, 3);
      assert.deepEqual(progress.at(-1), { phase: "saving" });
      written = data;
      return { $id: id, ...data };
    } },
  });
  await api.createPost({ userId: "person-1", caption: "Three photos", file: files, onProgress: (next) => progress.push(next) });
  assert.deepEqual(uploaded.map((item) => item.name), files.map((file) => file.name));
  assert.deepEqual(JSON.parse(written.media).map((item) => item.fileId), uploaded.map((item) => item.id));
  assert.equal(written.imageId, uploaded[0].id);
  assert.equal(written.imageUrl, JSON.parse(written.media)[0].url);
  const percentages = progress.flatMap((next) => next.phase === "uploading" && next.percent !== undefined ? [next.percent] : []);
  for (const expected of [10, 50, 90, 100]) assert.ok(percentages.includes(expected));
  assert.ok(percentages.every((percent, index) => index === 0 || percent >= percentages[index - 1]));
  assert.equal(percentages.at(-1), 100);
});

test("a video and generated cover persist together while old image fields point to the cover", async (t) => {
  const file = videoFile();
  const cover = photo("cover.jpg", 2);
  const progress = [];
  const uploads = [];
  let written;
  const api = await loadPostApi(t, {
    prepareVideo: async (selected) => {
      assert.equal(selected, file);
      assert.deepEqual(progress.at(-1), { phase: "preparing" });
      assert.equal(uploads.length, 0);
      return { poster: cover, duration: 12.5 };
    },
    storage: { createFile: async (_bucket, id, selected, _permissions, update) => {
      uploads.push({ id, file: selected });
      update({ progress: 50 });
      return { $id: id };
    } },
    databases: { createDocument: async (_db, _collection, id, data) => { written = data; return { $id: id, ...data }; } },
  });
  await api.createPost({ userId: "person-1", caption: "A short clip", file: [file], onProgress: (next) => progress.push(next) });
  assert.deepEqual(uploads.map((item) => item.file), [file, cover]);
  const [item] = JSON.parse(written.media);
  assert.equal(item.type, "video");
  assert.equal(item.fileId, uploads[0].id);
  assert.equal(item.posterId, uploads[1].id);
  assert.equal(item.mimeType, "video/mp4");
  assert.equal(item.duration, 12.5);
  assert.equal(written.imageId, item.posterId);
  assert.equal(written.imageUrl, item.posterUrl);
  assert.notEqual(written.imageUrl, item.url);
  assert.ok(progress.some((next) => next.percent === 40));
  assert.ok(progress.some((next) => next.percent === 90));
  assert.deepEqual(progress.at(-1), { phase: "saving" });
});

test("invalid selections and video preparation failure reject before any upload or document write", async (t) => {
  const api = await loadPostApi(t, {
    storage: { createFile: async () => assert.fail("Invalid media must not upload") },
    databases: { createDocument: async () => assert.fail("Invalid media must not publish") },
    prepareVideo: async () => { throw new MediaValidationError("Videos must be 60 seconds or shorter."); },
  });
  for (const files of [[], Array.from({ length: 7 }, () => photo()), [videoFile(), photo()],
    [new File(["text"], "text.txt", { type: "text/plain" })]]) {
    await assert.rejects(api.createPost({ userId: "person-1", caption: "Draft", file: files }), MediaValidationError);
  }
  await assert.rejects(api.createPost({ userId: "person-1", caption: "Draft", file: [videoFile()] }), /60 seconds/);
  assert.equal(postSaveErrorMessage(new MediaValidationError("Choose up to 6 photos, or one video."), "Create"),
    "Choose up to 6 photos, or one video.");
});

test("a later upload failure cleans this attempt including its partially created file and never writes a post", async (t) => {
  t.mock.method(console, "log", () => {});
  const error = new TypeError("Second upload interrupted");
  const allocated = [];
  const deleted = [];
  let writes = 0;
  const api = await loadPostApi(t, {
    storage: {
      createFile: async (_bucket, id) => {
        allocated.push(id);
        if (allocated.length === 2) throw error;
        return { $id: id };
      },
      deleteFile: async (_bucket, id) => deleted.push(id),
    },
    databases: { createDocument: async () => { writes++; } },
  });
  await assert.rejects(api.createPost({ userId: "person-1", caption: "Draft", file: [photo("one.jpg"), photo("two.jpg")] }), (received) => received === error);
  assert.deepEqual(deleted.sort(), allocated.sort());
  assert.equal(writes, 0);
});

test("oversized serialized media is rejected before a document request and all new files are cleaned", async (t) => {
  const deleted = [];
  let id;
  const api = await loadPostApi(t, {
    storage: {
      createFile: async (_bucket, allocated) => { id = allocated; return { $id: allocated }; },
      getFileView: () => `https://example.test/photo?access=${"a".repeat(6000)}`,
      deleteFile: async (_bucket, fileId) => deleted.push(fileId),
    },
    databases: {
      createDocument: async () => assert.fail("The schema cannot accept this media value"),
      getDocument: async () => assert.fail("A local metadata rejection has no ambiguous remote write"),
    },
  });
  await assert.rejects(api.createPost({ userId: "person-1", caption: "Draft", file: [photo()] }), MediaValidationError);
  assert.deepEqual(deleted, [id]);
});

test("a rejected post write verifies absence before cleaning uploaded files", async (t) => {
  const error = { code: 400, type: "document_invalid_structure" };
  const events = [];
  let uploaded;
  let allocatedPost;
  const api = await loadPostApi(t, {
    storage: {
      createFile: async (_bucket, id) => { uploaded = id; return { $id: id }; },
      deleteFile: async (_bucket, id) => events.push(`delete:${id}`),
    },
    databases: {
      createDocument: async (_db, _collection, id) => { allocatedPost = id; events.push("write"); throw error; },
      getDocument: async (_db, _collection, id) => {
        assert.equal(id, allocatedPost);
        events.push("verify");
        throw { code: 404, type: "document_not_found" };
      },
    },
  });
  await assert.rejects(api.createPost({ userId: "person-1", caption: "Draft", file: [photo()] }), (received) => received === error);
  assert.deepEqual(events, ["write", "verify", `delete:${uploaded}`]);
});

test("an ambiguous write with failed verification keeps every new file; a committed lost response recovers success", async (t) => {
  const error = new TypeError("The write response was lost");
  const deleted = [];
  let stored;
  let unavailable = true;
  const api = await loadPostApi(t, {
    storage: {
      createFile: async (_bucket, id) => ({ $id: id }),
      deleteFile: async (_bucket, id) => deleted.push(id),
    },
    databases: {
      createDocument: async (_db, _collection, id, data) => { stored = { $id: id, ...data }; throw error; },
      getDocument: async () => {
        if (unavailable) throw { code: 503 };
        return stored;
      },
    },
  });
  await assert.rejects(api.createPost({ userId: "person-1", caption: "Uncertain", file: [photo()] }), (received) => received === error);
  assert.deepEqual(deleted, []);
  unavailable = false;
  const recovered = await api.createPost({ userId: "person-1", caption: "Committed", file: [photo("next.jpg")] });
  assert.equal(recovered.$id, stored.$id);
  assert.equal(recovered.caption, "Committed");
  assert.deepEqual(deleted, []);
});

test("text-only edits preserve the entire current media collection and social relationships despite a stale form snapshot", async (t) => {
  const stored = oldMediaPost();
  const api = await loadPostApi(t, {
    storage: { createFile: async () => assert.fail("Text edits cannot upload") },
    databases: { updateDocument: async (_db, _collection, id, data) => {
      assert.equal(id, stored.$id);
      for (const field of ["media", "imageId", "imageUrl", "likes", "save"]) assert.equal(field in data, false);
      return { ...stored, ...data };
    } },
  });
  const updated = await api.updatePost({ postId: stored.$id, imageId: "stale-image", imageUrl: "https://example.test/stale.jpg",
    media: JSON.stringify([mediaItem("stale-image")]), caption: "New text", file: [] });
  assert.equal(updated.media, stored.media);
  assert.equal(updated.imageId, stored.imageId);
  assert.deepEqual(updated.likes, stored.likes);
  assert.deepEqual(updated.save, stored.save);
});

test("successful replacement cleans all previous media and covers only after the new post is saved", async (t) => {
  const stored = oldMediaPost();
  const deleted = [];
  const events = [];
  let newId;
  const api = await loadPostApi(t, {
    storage: {
      createFile: async (_bucket, id) => { newId = id; events.push("upload"); return { $id: id }; },
      deleteFile: async (_bucket, id) => { events.push("cleanup"); deleted.push(id); },
    },
    databases: {
      getDocument: async () => { events.push("read-current"); return stored; },
      updateDocument: async (_db, _collection, id, data) => {
        assert.deepEqual(deleted, []);
        events.push("write");
        return { ...stored, $id: id, ...data };
      },
    },
  });
  const updated = await api.updatePost({ postId: stored.$id, imageId: "stale-image", imageUrl: "https://example.test/stale.jpg",
    caption: "Replacement", file: [photo()] });
  assert.deepEqual(events.slice(0, 3), ["read-current", "upload", "write"]);
  assert.deepEqual(deleted.sort(), ["old-cover", "old-image", "old-video"]);
  assert.equal(updated.imageId, newId);
  assert.equal(JSON.parse(updated.media).length, 1);
  assert.deepEqual(updated.likes, stored.likes);
});

test("failed replacement cleans new files after verification and leaves all prior media intact", async (t) => {
  const stored = oldMediaPost();
  const error = { code: 403 };
  const deleted = [];
  let newId;
  let reads = 0;
  const api = await loadPostApi(t, {
    storage: {
      createFile: async (_bucket, id) => { newId = id; return { $id: id }; },
      deleteFile: async (_bucket, id) => deleted.push(id),
    },
    databases: {
      getDocument: async () => { reads++; return stored; },
      updateDocument: async () => { throw error; },
    },
  });
  await assert.rejects(api.updatePost({ postId: stored.$id, imageId: stored.imageId, imageUrl: stored.imageUrl,
    caption: "Draft replacement", file: [photo()] }), (received) => received === error);
  assert.equal(reads, 2);
  assert.deepEqual(deleted, [newId]);
  assert.equal(JSON.parse(stored.media)[0].fileId, "old-video");
});

test("a concurrently retained new media file is excluded from cleanup after an ambiguous write", async (t) => {
  const error = new TypeError("Lost response");
  const ids = [];
  const deleted = [];
  let stored;
  const api = await loadPostApi(t, {
    storage: {
      createFile: async (_bucket, id) => { ids.push(id); return { $id: id }; },
      deleteFile: async (_bucket, id) => deleted.push(id),
    },
    databases: {
      createDocument: async (_db, _collection, id, data) => {
        const [first] = JSON.parse(data.media);
        stored = { $id: id, ...data, media: JSON.stringify([first]) };
        throw error;
      },
      getDocument: async () => stored,
    },
  });
  await assert.rejects(api.createPost({ userId: "person-1", caption: "Concurrent edit", file: [photo("one.jpg"), photo("two.jpg")] }), (received) => received === error);
  assert.deepEqual(deleted, [ids[1]]);
});

test("deleting a post first removes its document, then deduplicates and cleans all images, video and cover files", async (t) => {
  t.mock.method(console, "log", () => {});
  const stored = oldMediaPost();
  const events = [];
  const api = await loadPostApi(t, {
    storage: { deleteFile: async (_bucket, id) => {
      events.push(`file:${id}`);
      if (id === "old-cover") throw new TypeError("Best-effort storage cleanup failed");
    } },
    databases: {
      getDocument: async () => { events.push("read"); return stored; },
      deleteDocument: async () => { events.push("delete-document"); },
    },
  });
  await api.deletePost(stored.$id, "stale-form-image");
  assert.deepEqual(events.slice(0, 2), ["read", "delete-document"]);
  assert.deepEqual(events.slice(2).sort(), ["file:old-cover", "file:old-image", "file:old-video"]);
});

test("a failed document deletion cannot delete any media files and legacy single-image posts still clean up", async (t) => {
  const error = { code: 403 };
  const deleted = [];
  let mayDelete = false;
  const api = await loadPostApi(t, {
    storage: { deleteFile: async (_bucket, id) => deleted.push(id) },
    databases: {
      getDocument: async () => ({ $id: "legacy", imageId: "legacy-photo", imageUrl: "https://example.test/old.jpg" }),
      deleteDocument: async () => { if (!mayDelete) throw error; },
    },
  });
  await assert.rejects(api.deletePost("legacy", "legacy-photo"), (received) => received === error);
  assert.deepEqual(deleted, []);
  mayDelete = true;
  await api.deletePost("legacy", "legacy-photo");
  assert.deepEqual(deleted, ["legacy-photo"]);
});

test("post form validation accepts six photos or one video while profile photos retain single-image rules", () => {
  const post = { caption: "A valid post", location: "Sydney", tags: "test" };
  assert.equal(CreatePostValidation.safeParse({ ...post, file: Array.from({ length: 6 }, () => photo()) }).success, true);
  assert.equal(CreatePostValidation.safeParse({ ...post, file: [videoFile()] }).success, true);
  assert.equal(CreatePostValidation.safeParse({ ...post, file: [videoFile(), photo()] }).success, false);
  assert.equal(CreatePostValidation.safeParse({ ...post, file: [] }).success, false);
  assert.equal(PostValidation.safeParse({ ...post, file: [] }).success, true);
  const profile = { name: "Test member", username: "member", email: "member@example.test", bio: "" };
  assert.equal(ProfileValidation.safeParse({ ...profile, file: [photo()] }).success, true);
  assert.equal(ProfileValidation.safeParse({ ...profile, file: [videoFile()] }).success, false);
  assert.equal(ProfileValidation.safeParse({ ...profile, file: [photo(), photo()] }).success, false);
});

test("a failed video cover upload cleans its video and partial cover without publishing", async (t) => {
  t.mock.method(console, "log", () => {});
  const ids = [];
  const deleted = [];
  const error = new TypeError("Cover upload interrupted");
  const api = await loadPostApi(t, {
    prepareVideo: async () => ({ poster: photo("cover.jpg"), duration: 15 }),
    storage: {
      createFile: async (_bucket, id) => {
        ids.push(id);
        if (ids.length === 2) throw error;
        return { $id: id };
      },
      deleteFile: async (_bucket, id) => deleted.push(id),
    },
    databases: { createDocument: async () => assert.fail("A cover failure must not publish a video") },
  });
  await assert.rejects(api.createPost({ userId: "person-1", caption: "Video draft", file: [videoFile()] }), (received) => received === error);
  assert.equal(new Set(ids).size, 2, "Media uploads require distinct preallocated IDs, not the SDK unique() placeholder");
  assert.deepEqual(deleted.sort(), ids.sort());
});

test("an update committed before its response was lost recovers the post and cleans old files only", async (t) => {
  const old = oldMediaPost();
  let current = old;
  const deleted = [];
  let newId;
  const api = await loadPostApi(t, {
    storage: {
      createFile: async (_bucket, id) => { newId = id; return { $id: id }; },
      deleteFile: async (_bucket, id) => deleted.push(id),
    },
    databases: {
      getDocument: async () => current,
      updateDocument: async (_db, _collection, id, data) => {
        current = { ...old, $id: id, ...data };
        throw new TypeError("Update response lost");
      },
    },
  });
  const updated = await api.updatePost({ postId: old.$id, imageId: old.imageId, imageUrl: old.imageUrl,
    caption: "Committed replacement", file: [photo()] });
  assert.equal(updated.imageId, newId);
  assert.equal(updated.caption, "Committed replacement");
  assert.deepEqual(deleted.sort(), ["old-cover", "old-image", "old-video"]);
  assert.equal(deleted.includes(newId), false);
});
