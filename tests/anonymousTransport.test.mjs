import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

let sequence = 0;
async function fixture(t) {
  const profile = { $id: "profile", name: "Public author", username: "author", imageUrl: "https://example.test/avatar.jpg" };
  const post = { $id: "post", $createdAt: "2026-01-01", $updatedAt: "2026-01-01", caption: "Public post",
    imageId: "photo", imageUrl: "https://example.test/photo.jpg", media: null, location: "", tags: [], creator: profile, likes: [] };
  const comment = { $id: "comment", postId: "post", content: "Public comment", deleted: false, parentId: null,
    rootId: null, $createdAt: "2026-01-01", author: profile, canDelete: false, replyCount: 0 };
  const state = { fetches: [], sdk: [], failSDK: false, http: 201, malformed: false,
    appwriteConfig: { url: "https://example.test/v1/", projectId: "project" },
    client: { headers: { "X-Appwrite-JWT": "TOKEN_SECRET", "X-Fallback-Cookies": "COOKIE_SECRET" } } };
  const result = (body, anonymous) => {
    switch (body.action) {
      case "publicPosts": return { documents: [post], total: 1, nextCursor: null };
      case "publicPost": return { post };
      case "publicProfile": return { profile: { ...profile, bio: "Bio", posts: [post], postCount: 1 } };
      case "publicPeople": return { documents: [profile], total: 1, nextCursor: null };
      case "commentCount": return { count: 3 };
      case "listComments": return { comments: [{ ...comment, canDelete: !anonymous }], nextCursor: null };
      case "getComment": return { comment: { ...comment, canDelete: !anonymous } };
      case "getLikes": case "setLike": return { postId: "post", likes: ["profile"] };
      case "get": return { following: !anonymous, counts: { followers: 2, following: 1 } };
      case "listConnections": return { profiles: [profile], nextCursor: null };
      case "set": return { following: body.following };
      case "listFollowing": return { accountIds: ["private-account"] };
      case "listNotifications": return { notifications: [], nextCursor: null };
      case "unreadCount": return { count: 0 };
      case "markNotificationRead": return { id: "notification" };
      case "markAllNotificationsRead": return {};
      default: throw new Error(`Unhandled fixture action ${body.action}`);
    }
  };
  state.execution = (body, anonymous) => ({ status: "completed", responseStatusCode: 200,
    responseBody: JSON.stringify(result(body, anonymous)) });
  const key = `__anonymous_transport_${sequence++}`;
  globalThis[key] = state;
  t.after(() => { delete globalThis[key]; });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    state.fetches.push({ url, options });
    assert.equal(options.credentials, "omit");
    assert.equal(options.method, "POST");
    const headers = new Headers(options.headers);
    assert.equal(headers.get("X-Appwrite-Project"), "project");
    for (const header of ["cookie", "authorization", "x-appwrite-jwt", "x-appwrite-key", "x-fallback-cookies"]) assert.equal(headers.has(header), false);
    assert.doesNotMatch(JSON.stringify(options), /TOKEN_SECRET|COOKIE_SECRET/);
    const payload = JSON.parse(options.body);
    assert.equal(payload.async, false);
    assert.equal(payload.path, "/");
    assert.equal(payload.method, "POST");
    if (state.http >= 400) return Response.json({ message: "PRIVATE_SERVER_ERROR" }, { status: state.http });
    return Response.json(state.malformed ? {} : state.execution(JSON.parse(payload.body), true), { status: state.http });
  });
  const asModule = (source) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
  const sdkUrl = new URL("../node_modules/appwrite/dist/esm/sdk.js", import.meta.url).href;
  const appwrite = asModule(`
    import {AppwriteException} from ${JSON.stringify(sdkUrl)}; export {AppwriteException};
    const state=globalThis[${JSON.stringify(key)}];
    export class Functions { constructor(client){this.client=client;} async createExecution(id,body){
      state.sdk.push({id,body:JSON.parse(body),client:this.client});
      if(state.failSDK)throw new AppwriteException("Authenticated session rejected",401);
      return state.execution(JSON.parse(body),false);
    }}
  `);
  const config = asModule(`export const {appwriteConfig,client}=globalThis[${JSON.stringify(key)}];`);
  const modules = new Map();
  async function load(name) {
    if (modules.has(name)) return modules.get(name);
    const sourceUrl = new URL(`../src/lib/appwrite/${name}.ts`, import.meta.url);
    const source = ts.transpileModule(await readFile(sourceUrl, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const anonymous = name !== "anonymous" ? await load("anonymous") : undefined;
    const executable = source.replace(/from "([^"]+)"/g, (_match, specifier) => {
      if (specifier === "./config") return `from "${config}"`;
      if (specifier === "./anonymous") return `from "${anonymous.url}"`;
      if (specifier === "appwrite") return `from "${appwrite}"`;
      if (specifier === "zod") return `from "${import.meta.resolve("zod")}"`;
      return `from "${new URL(`${specifier}.ts`, sourceUrl)}"`;
    });
    const url = asModule(executable);
    const exports = await import(url);
    const loaded = { exports, url };
    modules.set(name, loaded);
    return loaded;
  }
  return { state, load: async (name) => (await load(name)).exports };
}

test("all public content loads independently of a stale authenticated SDK client and uses no credentials", async (t) => {
  const { state, load } = await fixture(t);
  state.failSDK = true;
  const api = await load("public");
  assert.equal((await api.getPublicPosts()).documents[0].$id, "post");
  assert.equal((await api.getPublicPost("post")).$id, "post");
  assert.equal((await api.getPublicProfile("profile")).postCount, 1);
  assert.equal((await api.getPublicPeople()).documents[0].name, "Public author");
  assert.equal(state.fetches.length, 4);
  assert.equal(state.sdk.length, 0);
  assert.ok(state.fetches.every(({ url }) => url === "https://example.test/v1/functions/zeronet-follows/executions"));
});

test("explicit guest social and follow reads use anonymous transport and preserve guest ownership/pair flags", async (t) => {
  const { state, load } = await fixture(t);
  const social = await load("social");
  const follows = await load("follows");
  assert.equal((await social.getCommentCount("post", true)).count, 3);
  assert.equal((await social.listComments("post", undefined, undefined, true)).comments[0].canDelete, false);
  assert.equal((await social.getComment("comment", true)).canDelete, false);
  assert.deepEqual((await social.getPostLikes("post", true)).likes, ["profile"]);
  assert.equal((await follows.getFollow("profile", true, true)).following, false);
  assert.equal((await follows.listConnections("profile", "followers", undefined, true)).profiles[0].$id, "profile");
  assert.equal(state.fetches.length, 6);
  assert.equal(state.sdk.length, 0);
});

test("authenticated reads, writes and private reads retain the SDK session and never retry anonymously on 401", async (t) => {
  const { state, load } = await fixture(t);
  const social = await load("social");
  const follows = await load("follows");
  assert.equal((await social.getComment("comment")).canDelete, true);
  assert.equal((await follows.getFollow("profile", true)).following, true);
  await social.setPostLike("post", true);
  await social.listNotifications();
  await social.unreadNotificationCount();
  await social.markNotificationRead("notification");
  await social.markAllNotificationsRead();
  await follows.setFollow("profile", true);
  await follows.listFollowingAccounts();
  assert.ok(state.sdk.length >= 9);
  assert.ok(state.sdk.every((call) => call.client === state.client));
  assert.equal(state.fetches.length, 0);
  state.failSDK = true;
  await assert.rejects(social.getPostLikes("post"), (error) => error.code === 401);
  await assert.rejects(follows.getFollow("profile", true), (error) => error.code === 401);
  assert.equal(state.fetches.length, 0);
});

test("anonymous transport refuses writes/private actions before fetch and preserves safe HTTP errors", async (t) => {
  const { state, load } = await fixture(t);
  const { executeAnonymous } = await load("anonymous");
  for (const action of ["set", "listFollowing", "setLike", "createComment", "deleteComment", "listNotifications", "unreadCount", "markNotificationRead", "markAllNotificationsRead"]) {
    await assert.rejects(executeAnonymous({ action }), (error) => error.code === 401);
  }
  assert.equal(state.fetches.length, 0);
  state.http = 403;
  await assert.rejects(executeAnonymous({ action: "publicPeople" }), (error) => error.code === 403 && !error.message.includes("PRIVATE_SERVER_ERROR"));
  state.http = 201;
  state.malformed = true;
  await assert.rejects(executeAnonymous({ action: "publicPeople" }), (error) => error.code === 502);
});
