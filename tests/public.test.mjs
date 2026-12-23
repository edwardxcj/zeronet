import assert from "node:assert/strict";
import test from "node:test";
import handler from "../functions/follows/src/main.js";

const origin = "https://appwrite.example.test";
const base = "/v1/databases/db/collections";
const paths = Object.fromEntries(["users", "posts", "comments", "notifications", "follows"]
  .map((name) => [name, `${base}/${name}/documents`]));
const clone = (value) => structuredClone(value);
const absent = () => Response.json({ type: "document_not_found" }, { status: 404 });

function setup(t) {
  for (const [key, value] of Object.entries({
    APPWRITE_FUNCTION_API_ENDPOINT: `${origin}/v1`, APPWRITE_FUNCTION_PROJECT_ID: "project",
    FOLLOWS_DATABASE_ID: "db", FOLLOWS_USERS_COLLECTION_ID: "users", SOCIAL_POSTS_COLLECTION_ID: "posts",
  })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => previous === undefined ? delete process.env[key] : process.env[key] = previous);
  }
  const tables = Object.fromEntries(Object.keys(paths).map((name) => [name, new Map()]));
  const seed = (table, id, value) => tables[table].set(id, { $id: id, $createdAt: "2026-01-01T00:00:00.000Z", ...clone(value) });
  for (const name of ["owner", "liker", "viewer"]) seed("users", `${name}-profile`, {
    accountId: `${name}-account`, name, username: name, bio: "Public bio", imageUrl: `https://example.test/${name}.jpg`,
    email: "EMAIL_SECRET", save: [{ id: "SAVE_SECRET" }], liked: ["LIKED_SECRET"], $permissions: ["PERMISSION_SECRET"],
  });
  for (let index = 0; index < 24; index++) seed("posts", `post-${String(index).padStart(2, "0")}`, {
    visible: true, $updatedAt: `2026-01-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`,
    creator: clone(tables.users.get("owner-profile")), caption: `Public photo ${index}`, location: "Sydney", tags: ["art"],
    imageId: `image-${index}`, imageUrl: "https://example.test/photo.jpg",
    media: JSON.stringify([{ type: "image", fileId: `image-${index}`, url: "https://example.test/photo.jpg",
      mimeType: "image/jpeg", email: "EMAIL_SECRET", accountId: "ACCOUNT_SECRET", save: ["SAVE_SECRET"] }]),
    likes: ["liker-profile", clone(tables.users.get("viewer-profile")), "liker-profile"],
    save: ["SAVE_SECRET"], liked: ["LIKED_SECRET"], email: "EMAIL_SECRET", accountId: "ACCOUNT_SECRET",
    $permissions: ["PERMISSION_SECRET"], notifications: ["NOTIFICATION_SECRET"],
  });
  seed("posts", "private-post", { visible: false, creator: clone(tables.users.get("owner-profile")),
    caption: "PRIVATE_POST_CONTENT", likes: [], imageUrl: "https://example.test/private.jpg" });
  seed("comments", "root", { postId: "post-00", authorId: "owner-account", content: "Public comment", deleted: false,
    parentId: null, rootId: null, email: "EMAIL_SECRET" });
  seed("comments", "reply", { postId: "post-00", authorId: "liker-account", content: "Public reply", deleted: false,
    parentId: "root", rootId: "root" });
  seed("comments", "deleted", { postId: "post-00", authorId: "owner-account", content: "DELETED_SECRET", deleted: true,
    parentId: null, rootId: null });
  seed("comments", "private-comment", { postId: "private-post", authorId: "owner-account", content: "PRIVATE_COMMENT_CONTENT", deleted: false });
  seed("follows", "incoming", { followerId: "liker-account", followingId: "owner-account" });
  seed("follows", "incoming-ghost", { followerId: "deleted-account", followingId: "owner-account" });
  seed("follows", "self-edge", { followerId: "owner-account", followingId: "owner-account" });
  seed("follows", "outgoing", { followerId: "owner-account", followingId: "viewer-account" });
  const calls = [];
  const failures = new Map();
  const log = [];
  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    calls.push({ url, method, headers });
    assert.equal(url.origin, origin);
    assert.equal(headers.get("X-Appwrite-Project"), "project");
    assert.equal(method, "GET", "Guest read paths must never issue any upstream write");
    if (url.pathname === "/v1/account") {
      assert.equal(headers.has("X-Appwrite-Key"), false);
      return headers.get("X-Appwrite-JWT") === "valid"
        ? Response.json({ $id: "viewer-account" }) : Response.json({ message: "PRIVATE_AUTH" }, { status: 401 });
    }
    const admin = headers.has("X-Appwrite-Key");
    if (admin) {
      assert.equal(headers.get("X-Appwrite-Key"), "runtime-key");
      assert.equal(headers.has("X-Appwrite-JWT"), false);
    }
    const entry = Object.entries(paths).find(([, path]) => url.pathname === path || url.pathname.startsWith(`${path}/`));
    assert.ok(entry, "Requests are restricted to known collection paths");
    const [table, path] = entry;
    const failure = failures.get(`${admin ? "admin" : "public"}:${table}`);
    if (failure) return failure(url);
    if (!admin) assert.equal(table, "posts", "Project-only requests check post permissions, not private user documents");
    const id = url.pathname === path ? undefined : url.pathname.slice(path.length + 1);
    const queries = [...url.searchParams].filter(([key]) => key.startsWith("queries["))
      .map(([, value]) => JSON.parse(value));
    if (id) {
      const row = tables[table].get(id);
      if (!row || !admin && !row.visible) return absent();
      return Response.json(clone(row));
    }
    let rows = [...tables[table].values()].map(clone).filter((row) => admin || row.visible);
    for (const item of queries) {
      if (item.method === "equal") rows = rows.filter((row) => item.values.includes(
        item.attribute === "creator" ? typeof row.creator === "string" ? row.creator : row.creator?.$id : row[item.attribute]));
      if (item.method === "search") rows = rows.filter((row) => row[item.attribute]?.includes(item.values[0]));
      if (item.method === "isNull") rows = rows.filter((row) => row[item.attribute] == null);
    }
    const total = rows.length;
    const orders = queries.filter((item) => ["orderAsc", "orderDesc"].includes(item.method));
    rows.sort((left, right) => {
      for (const item of orders) {
        const comparison = String(left[item.attribute]).localeCompare(String(right[item.attribute]));
        if (comparison) return item.method === "orderAsc" ? comparison : -comparison;
      }
      return 0;
    });
    const cursor = queries.find((item) => item.method === "cursorAfter")?.values[0];
    if (cursor) {
      const index = rows.findIndex((row) => row.$id === cursor);
      if (index < 0) return Response.json({ type: "query_cursor_not_found" }, { status: 400 });
      rows = rows.slice(index + 1);
    }
    rows = rows.slice(0, queries.find((item) => item.method === "limit")?.values[0] ?? 25);
    // Return expanded private fields even when select is used, so DTO tests prove
    // the gateway's output allowlist rather than trusting this mock to strip them.
    return Response.json({ total, documents: rows });
  });
  const invoke = (body, { token, method = "POST", raw = false } = {}) => handler({
    req: { method, headers: { "x-appwrite-key": "runtime-key", ...(token === undefined ? {} : { "x-appwrite-user-jwt": token }) },
      ...(raw ? { bodyText: body } : { bodyJson: body }) },
    res: { json: (data, status = 200) => ({ status, data }) }, error: (message) => log.push(message),
  });
  return { invoke, tables, calls, failures, log, seed };
}

function assertSafe(value) {
  const serialized = JSON.stringify(value);
  assert.doesNotMatch(serialized, /EMAIL_SECRET|ACCOUNT_SECRET|SAVE_SECRET|LIKED_SECRET|NOTIFICATION_SECRET|PERMISSION_SECRET|DELETED_SECRET|PRIVATE_POST_CONTENT|PRIVATE_COMMENT_CONTENT/);
  const visit = (item) => {
    if (Array.isArray(item)) return item.forEach(visit);
    if (item && typeof item === "object") {
      for (const key of ["email", "accountId", "save", "liked", "$permissions", "authorId", "recipientId", "followerId", "followingId"]) {
        assert.equal(Object.hasOwn(item, key), false, `Private field ${key} must not cross the gateway`);
      }
      Object.values(item).forEach(visit);
    }
  };
  visit(value);
}

test("anonymous post pages use project-only permissions and expose sanitized public content in stable pages", async (t) => {
  const { invoke, calls } = setup(t);
  const first = await invoke({ action: "publicPosts", order: "created" });
  assert.equal(first.status, 200);
  assert.equal(first.data.documents.length, 20);
  assert.equal(first.data.total, 24);
  const second = await invoke({ action: "publicPosts", order: "created", cursor: first.data.nextCursor });
  assert.equal(second.status, 200);
  assert.equal(second.data.documents.length, 4);
  assert.equal(second.data.nextCursor, null);
  const ids = [...first.data.documents, ...second.data.documents].map((post) => post.$id);
  assert.equal(new Set(ids).size, 24);
  assert.equal(ids.includes("private-post"), false);
  const post = first.data.documents[0];
  assert.equal(post.creator.name, "owner");
  assert.deepEqual(post.likes, ["liker-profile", "viewer-profile"]);
  assertSafe(first.data);
  assertSafe(second.data);
  assertSafe(JSON.parse(post.media));
  const publicReads = calls.filter(({ headers }) => !headers.has("X-Appwrite-Key"));
  assert.equal(publicReads.length, 2);
  assert.ok(publicReads.every(({ url, headers }) => url.pathname === paths.posts && !headers.has("X-Appwrite-JWT")));
  const relationReads = calls.filter(({ headers, url }) => headers.has("X-Appwrite-Key") && url.pathname === paths.posts);
  assert.ok(relationReads.every(({ url }) => {
    const queries = [...url.searchParams.values()].map(JSON.parse);
    assert.deepEqual(queries.find((item) => item.method === "select").values, ["$id", "creator.$id", "likes.$id"]);
    return !queries.find((item) => item.method === "equal").values.includes("private-post");
  }));
});

test("public profile, People and direct post return no private user fields or private posts", async (t) => {
  const { invoke } = setup(t);
  const single = await invoke({ action: "publicPost", postId: "post-00" });
  assert.equal(single.status, 200);
  assert.equal(single.data.post.$id, "post-00");
  const profile = await invoke({ action: "publicProfile", targetId: "owner-profile" });
  assert.equal(profile.status, 200);
  assert.equal(profile.data.profile.name, "owner");
  assert.equal(profile.data.profile.bio, "Public bio");
  assert.equal(profile.data.profile.postCount, 24);
  assert.equal(profile.data.profile.posts.length, 20);
  const people = await invoke({ action: "publicPeople", limit: 2 });
  assert.equal(people.status, 200);
  assert.equal(people.data.total, 3);
  assert.equal(people.data.documents.length, 2);
  const next = await invoke({ action: "publicPeople", limit: 2, cursor: people.data.nextCursor });
  assert.equal(next.data.documents.length, 1);
  assert.equal(next.data.nextCursor, null);
  [single, profile, people, next].forEach((result) => assertSafe(result.data));
});

test("public search, creator filters and ordering are fixed server-built queries", async (t) => {
  const { invoke, calls } = setup(t);
  const result = await invoke({ action: "publicPosts", order: "updated", search: "photo 2", creatorId: "owner-profile" });
  assert.equal(result.status, 200);
  assert.equal(result.data.documents.length, 5);
  assert.equal(result.data.documents[0].$id, "post-23");
  const read = calls.find(({ headers }) => !headers.has("X-Appwrite-Key"));
  const queries = [...read.url.searchParams.values()].map(JSON.parse);
  assert.deepEqual(queries.find((item) => item.method === "search"), { method: "search", attribute: "caption", values: ["photo 2"] });
  assert.deepEqual(queries.find((item) => item.method === "equal"), { method: "equal", attribute: "creator", values: ["owner-profile"] });
  assert.deepEqual(queries.find((item) => item.method === "orderDesc"), { method: "orderDesc", attribute: "$updatedAt" });
  const selection = queries.find((item) => item.method === "select").values;
  for (const field of ["creator", "creator.*", "likes", "save", "liked", "email", "accountId", "*"]) {
    assert.equal(selection.includes(field), false, "Project-only content reads must not expand user relationships");
  }
  assertSafe(result.data);
});

test("anonymous public social reads retain safe comments, replies, tombstones and actual likes", async (t) => {
  const { invoke } = setup(t);
  assert.deepEqual(await invoke({ action: "commentCount", postId: "post-00" }), { status: 200, data: { count: 2 } });
  const roots = await invoke({ action: "listComments", postId: "post-00" });
  assert.equal(roots.status, 200);
  assert.equal(roots.data.comments.length, 2);
  assert.equal(roots.data.comments.find((comment) => comment.$id === "root").replyCount, 1);
  assert.equal(roots.data.comments.find((comment) => comment.$id === "deleted").content, "");
  assert.ok(roots.data.comments.every((comment) => comment.canDelete === false));
  const replies = await invoke({ action: "listComments", postId: "post-00", rootId: "root" });
  assert.equal(replies.data.comments[0].content, "Public reply");
  const single = await invoke({ action: "getComment", commentId: "reply" });
  assert.equal(single.data.comment.canDelete, false);
  const likes = await invoke({ action: "getLikes", postId: "post-00" });
  assert.deepEqual(likes.data.likes, ["liker-profile", "viewer-profile"]);
  [roots, replies, single, likes].forEach((result) => assertSafe(result.data));
});

test("anonymous follow counts and connection lists expose public profiles but no pair state or private account IDs", async (t) => {
  const { invoke } = setup(t);
  const count = await invoke({ action: "get", targetId: "owner-profile", includeCounts: true });
  assert.deepEqual(count, { status: 200, data: { following: false, counts: { followers: 1, following: 1 } } });
  assert.deepEqual(await invoke({ action: "get", targetId: "owner-profile" }), { status: 200, data: { following: false } });
  for (const direction of ["followers", "following"]) {
    const result = await invoke({ action: "listConnections", targetId: "owner-profile", direction });
    assert.equal(result.status, 200);
    assert.equal(result.data.profiles.length, 1);
    assertSafe(result.data);
  }
});

test("a private post denies every anonymous post or social route before admin post aggregation", async (t) => {
  const { invoke, calls } = setup(t);
  for (const body of [
    { action: "publicPost", postId: "private-post" }, { action: "commentCount", postId: "private-post" },
    { action: "listComments", postId: "private-post" }, { action: "getLikes", postId: "private-post" },
    { action: "getComment", commentId: "private-comment" },
  ]) {
    const result = await invoke(body);
    assert.equal(result.status, 404);
    assertSafe(result.data);
  }
  assert.equal(calls.some(({ headers, url }) => headers.has("X-Appwrite-Key") && url.pathname.startsWith(paths.posts)), false);
});

test("every mutation and private read requires JWT before any upstream request", async (t) => {
  const { invoke, calls } = setup(t);
  for (const body of [
    { action: "listFollowing" }, { action: "set", targetId: "owner-profile", following: true },
    { action: "setLike", postId: "post-00", shouldLike: true },
    { action: "createComment", postId: "post-00", content: "No guest writes", requestId: "guest-write-123" },
    { action: "deleteComment", commentId: "root" }, { action: "listNotifications" }, { action: "unreadCount" },
    { action: "markNotificationRead", id: "private" }, { action: "markAllNotificationsRead" },
  ]) assert.equal((await invoke(body)).status, 401, body.action);
  assert.equal(calls.length, 0);
});

test("invalid and empty JWT never fall back to anonymous reads", async (t) => {
  const { invoke, calls } = setup(t);
  for (const body of [
    { action: "publicPosts" }, { action: "publicPost", postId: "post-00" },
    { action: "publicProfile", targetId: "owner-profile" }, { action: "publicPeople" },
    { action: "get", targetId: "owner-profile", includeCounts: true },
    { action: "listConnections", targetId: "owner-profile", direction: "followers" },
    { action: "commentCount", postId: "post-00" }, { action: "listComments", postId: "post-00" },
    { action: "getComment", commentId: "root" }, { action: "getLikes", postId: "post-00" },
  ]) assert.equal((await invoke(body, { token: "expired" })).status, 401);
  assert.ok(calls.every(({ url }) => url.pathname === "/v1/account"));
  calls.length = 0;
  assert.equal((await invoke({ action: "publicPosts" }, { token: "" })).status, 401);
  assert.equal(calls.length, 0);
});

test("authenticated public browsing still uses anonymous post permissions after verifying the JWT", async (t) => {
  const { invoke, calls } = setup(t);
  const result = await invoke({ action: "publicPosts" }, { token: "valid" });
  assert.equal(result.status, 200);
  assert.equal(calls[0].url.pathname, "/v1/account");
  const content = calls.find(({ headers, url }) => !headers.has("X-Appwrite-Key") && url.pathname === paths.posts);
  assert.equal(content.headers.has("X-Appwrite-JWT"), false);
  assertSafe(result.data);
});

test("malicious public query, select, path, cursor and limit inputs are rejected without reading Appwrite", async (t) => {
  const { invoke, calls } = setup(t);
  for (const body of [
    { action: "publicPosts", path: "/users" }, { action: "publicPosts", queries: ["anything"] },
    { action: "publicPosts", select: ["email"] }, { action: "publicPosts", cursor: "../private" },
    { action: "publicPosts", creatorId: "../private" }, { action: "publicPosts", order: "email" },
    { action: "publicPosts", search: "x".repeat(201) }, { action: "publicPosts", search: {} },
    { action: "publicPost", postId: "../private-post" }, { action: "publicProfile", targetId: "../owner-profile" },
    { action: "publicPeople", limit: 101 }, { action: "publicPeople", limit: 0 }, { action: "publicPeople", limit: 1.5 },
    { action: "publicPeople", cursor: "" }, { action: "getComment", commentId: "../notifications" },
  ]) assert.equal((await invoke(body)).status, 400, JSON.stringify(body));
  assert.equal((await invoke("{", { raw: true })).status, 400);
  assert.equal((await invoke({ action: "publicPosts" }, { method: "GET" })).status, 405);
  assert.equal(calls.length, 0);
});

test("unknown likes or failed permission checks return errors rather than fabricated public counts", async (t) => {
  const { invoke, tables, failures, log } = setup(t);
  delete tables.posts.get("post-00").likes;
  assert.equal((await invoke({ action: "publicPost", postId: "post-00" })).status, 500);
  assert.equal((await invoke({ action: "getLikes", postId: "post-00" })).status, 500);
  failures.set("public:posts", () => Response.json({ message: "EMAIL_SECRET" }, { status: 503 }));
  const result = await invoke({ action: "publicPosts" });
  assert.equal(result.status, 500);
  assertSafe(result.data);
  assert.ok(log.every((message) => !message.includes("EMAIL_SECRET")));
});
