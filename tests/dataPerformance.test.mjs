import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { QueryClient } from "@tanstack/react-query";
import { completeProfilePosts } from "../src/lib/profilePosts.ts";

let nextFixture = 0;
const asModule = (source) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const sourceModule = async (path, resolve) => {
  const url = new URL(path, import.meta.url);
  const { outputText } = ts.transpileModule(await readFile(url, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
  });
  return asModule(outputText.replace(/from "([^"]+)"/g, (_match, specifier) => `from "${resolve(specifier, url)}"`));
};

async function fixture(t) {
  const f = {
    auth: { user: { id: "viewer" }, isAuthenticated: true },
    queryClient: new QueryClient(),
    calls: [], reads: [], homeDirty: 0, events: [],
    appwriteConfig: { url: "https://example.test/v1", databaseId: "db", userCollectionId: "users" },
  };
  const key = `__data_performance_${nextFixture++}`;
  globalThis[key] = f;
  t.after(() => { f.queryClient.clear(); delete globalThis[key]; });
  const ref = `globalThis[${JSON.stringify(key)}]`;
  const invalidate = f.queryClient.invalidateQueries.bind(f.queryClient);
  f.queryClient.invalidateQueries = (...args) => {
    f.events.push({ kind: "invalidate", queryKey: args[0]?.queryKey });
    return invalidate(...args);
  };
  const options = asModule(`const f=${ref};export const useQuery=x=>x;export const useInfiniteQuery=x=>x;export const useMutation=x=>x;export const useQueryClient=()=>f.queryClient;export const useIsMutating=()=>0;`);
  const auth = asModule(`export const useUserContext=()=>${ref}.auth;`);
  const stubModule = (names) => asModule(`const f=${ref};${names.map((name) => `export const ${name}=(...args)=>{f.calls.push({name:${JSON.stringify(name)},args});return Promise.resolve({$id:args[0],posts:[],postCount:0});};`).join("")}`);
  const api = stubModule(["createUserAccount", "signInAccount", "getCurrentUser", "signOutAccount", "getUsers", "createPost", "getPostById", "updatePost", "getUserPosts", "deletePost", "likePost", "getUserById", "updateUser", "getRecentPosts", "getInfinitePosts", "getFollowingCreatorIds", "getFollowingPosts", "searchPosts", "savePost", "deleteSavedPost"]);
  const publicApi = stubModule(["getPublicPeople", "getPublicPost", "getPublicPosts", "getPublicProfile"]);
  const socialApi = stubModule(["createComment", "deleteComment", "getPostLikes", "getComment", "getCommentCount", "listComments", "listNotifications", "markAllNotificationsRead", "markNotificationRead", "unreadNotificationCount"]);
  const followApi = stubModule(["getFollow", "setFollow", "listConnections", "listFollowingAccounts"]);
  const publicHome = asModule(`const f=${ref};export const markPublicHomeDirty=()=>{f.homeDirty++;f.events.push({kind:'dirty'});};`);
  const keys = await sourceModule("../src/lib/react-query/queryKeys.ts", () => assert.fail("Unexpected key import"));
  const sdk = new URL("../node_modules/appwrite/dist/esm/sdk.js", import.meta.url).href;
  const imports = {
    "@tanstack/react-query": options, "@/context/AuthContext": auth, appwrite: sdk,
    "@/lib/appwrite/api": api, "@/lib/appwrite/public": publicApi,
    "@/lib/appwrite/social": socialApi, "@/lib/appwrite/follows": followApi,
    "@/lib/publicHome": publicHome,
    "./queryKeys": keys, "@/lib/react-query/queryKeys": keys,
    "@/lib/appwrite/relationships": new URL("../src/lib/appwrite/relationships.ts", import.meta.url).href,
  };
  const resolve = (specifier) => { assert.ok(imports[specifier], `Unexpected hook import ${specifier}`); return imports[specifier]; };
  f.hooks = await import(await sourceModule("../src/lib/react-query/queriesAndMutations.ts", resolve));
  f.social = await import(await sourceModule("../src/lib/react-query/social.ts", resolve));
  f.follows = await import(await sourceModule("../src/lib/react-query/follows.ts", resolve));
  f.profilePosts = await import(await sourceModule("../src/lib/react-query/publicProfilePosts.ts", resolve));
  const config = asModule(`const f=${ref};export const appwriteConfig=f.appwriteConfig;export const account={};export const avatars={};export const storage={};export const databases={listDocuments:async(...args)=>{f.reads.push(args);return {documents:[],total:0};}};`);
  f.api = await import(await sourceModule("../src/lib/appwrite/api.ts", (specifier, url) => {
    if (specifier === "./config") return config;
    if (specifier === "./social") return asModule("export const setPostLike=()=>{};");
    if (specifier === "appwrite") return sdk;
    assert.ok(specifier.startsWith("."), `Unexpected API import ${specifier}`);
    return new URL(`${specifier}.ts`, url).href;
  }));
  return f;
}

test("creator cards request only public display fields instead of relationship graphs", async (t) => {
  const f = await fixture(t);
  await f.api.getUsers(10);
  const [database, collection, queries] = f.reads[0];
  assert.equal(database, "db"); assert.equal(collection, "users");
  assert.ok(queries.includes('select(["$id","name","username","imageUrl","bio"])'));
  assert.ok(queries.includes("limit(10)"));
  assert.doesNotMatch(queries.join(" "), /posts|liked|save|email|accountId/);
});

test("public profile header keeps one cache identity across sign-in and never reads private relationships", async (t) => {
  const f = await fixture(t);
  f.auth = { user: { id: "" }, isAuthenticated: false };
  const guest = f.hooks.useGetProfileHeader("author");
  await guest.queryFn();
  f.auth = { user: { id: "viewer" }, isAuthenticated: true };
  const signedIn = f.hooks.useGetProfileHeader("author");
  await signedIn.queryFn();
  assert.deepEqual(guest.queryKey, signedIn.queryKey);
  assert.deepEqual(signedIn.queryKey, ["getUserById", "author", "publicHeader", "public"]);
  assert.equal(signedIn.meta.public, true);
  assert.equal(signedIn.staleTime, 30_000);
  assert.deepEqual(f.calls.map((call) => call.name), ["getPublicProfile", "getPublicProfile"]);
  f.auth.user.id = "publicHeader";
  assert.notDeepEqual(f.hooks.useGetUserById("author").queryKey, signedIn.queryKey,
    "Public headers must not collide with a viewer ID that happens to match their namespace");
  f.auth.user.id = "viewer";
  assert.equal(f.hooks.useGetCurrentUser().staleTime, 15_000);
  assert.equal(f.hooks.useGetUsers(10).staleTime, 30_000);
  assert.equal(f.social.useCommentCount("post").staleTime, 15_000);
  assert.notEqual(f.social.useCommentCount("post").refetchOnMount, "always");
  assert.notEqual(f.social.useCommentCount("post").refetchOnWindowFocus, "always");
  assert.notEqual(f.follows.useGetFollow("author", true).refetchOnWindowFocus, "always");
});

test("homepage creators keep a public cache identity and use the anonymous reader across sign-in", async (t) => {
  const f = await fixture(t);
  f.auth = { user: { id: "" }, isAuthenticated: false };
  const guest = f.hooks.useGetHomeCreators();
  await guest.queryFn();
  f.auth = { user: { id: "viewer" }, isAuthenticated: true };
  const member = f.hooks.useGetHomeCreators();
  await member.queryFn();
  assert.deepEqual(guest.queryKey, ["getUsers", "homeCreators", "public", 10]);
  assert.deepEqual(member.queryKey, guest.queryKey);
  assert.equal(member.meta.public, true);
  assert.equal(member.staleTime, 30_000);
  assert.deepEqual(f.calls.map((call) => [call.name, call.args]), [
    ["getPublicPeople", [undefined, 10]], ["getPublicPeople", [undefined, 10]],
  ]);
  assert.notDeepEqual(member.queryKey, f.hooks.useGetUsers(10).queryKey);
});

test("only complete embedded profile posts skip pagination, including empty and exactly twenty posts", async (t) => {
  const f = await fixture(t);
  for (const count of [0, 5, 20]) {
    const posts = Array.from({ length: count }, (_, index) => ({ $id: `post-${index}` }));
    const complete = completeProfilePosts({ posts, postCount: count });
    assert.equal(complete, posts);
    assert.equal(f.profilePosts.usePublicProfilePosts("author", complete === undefined).enabled, false);
  }
  for (const profile of [undefined, { posts: [], postCount: 1 }, { posts: [{ $id: "p" }], postCount: 40 },
    { posts: [{ $id: "p" }, { $id: "p" }], postCount: 2 }, { posts: [null], postCount: 1 },
    { posts: ["p"], postCount: 1 }, { posts: [], postCount: -1 }]) {
    assert.equal(completeProfilePosts(profile), undefined);
  }
  const paged = f.profilePosts.usePublicProfilePosts("author", true);
  assert.equal(paged.enabled, true);
  assert.equal(paged.getNextPageParam({ nextCursor: "real-server-cursor" }), "real-server-cursor");
});

test("fresh save and like caches update immediately and profile edits invalidate cached headers and creator cards", async (t) => {
  const f = await fixture(t), client = f.queryClient;
  const profileKey = ["getCurrentUser", "viewer"], post = { $id: "post" };
  client.setQueryData(profileKey, { $id: "viewer", save: [] });
  await f.hooks.useSavePost().onSuccess({ $id: "saved" }, { post, userId: "viewer" });
  assert.equal(client.getQueryData(profileKey).save[0].post.$id, "post");
  await f.hooks.useDeleteSavedPost().onSuccess(undefined, "saved");
  assert.deepEqual(client.getQueryData(profileKey).save, []);
  assert.equal(f.homeDirty, 0, "Private saved records must not bypass the public cache");
  f.hooks.useLikePost().onSuccess({ $id: "post", likes: ["viewer"] }, { userId: "viewer" });
  assert.deepEqual(client.getQueryData(["postLikes", "viewer", "post"]).likes, ["viewer"]);
  const header = ["getUserById", "viewer", "publicHeader", "public"], people = ["getUsers", 10, "viewer"];
  client.setQueryData(header, { $id: "viewer" }); client.setQueryData(people, []);
  f.hooks.useUpdateUser().onSuccess({ $id: "viewer" });
  assert.equal(client.getQueryState(header).isInvalidated, true);
  assert.equal(client.getQueryState(people).isInvalidated, true);
});

test("public writes mark the shared homepage dirty before queries can refetch, while private saves do not", async (t) => {
  const f = await fixture(t);
  const runs = [
    () => f.hooks.useCreatePost().onSuccess({ $id: "new-post" }),
    () => f.hooks.useUpdatePost().onSuccess({ $id: "updated-post" }),
    () => f.hooks.useDeletePost().onSuccess(undefined, { postId: "deleted-post" }),
    () => f.hooks.useLikePost().onSuccess({ $id: "liked-post", likes: ["viewer"] }, { userId: "viewer" }),
    () => f.hooks.useUpdateUser().onSuccess({ $id: "viewer" }),
  ];
  const creators = ["getUsers", "homeCreators", "public", 10];
  f.queryClient.setQueryData(creators, { documents: [] });
  for (const run of runs) {
    const previous = f.homeDirty;
    f.events.length = 0;
    run();
    assert.equal(f.homeDirty, previous + 1);
    assert.equal(f.events[0]?.kind, "dirty");
    assert.ok(f.events.some((event) => event.kind === "invalidate" && event.queryKey?.[0] === "getRecentPosts"));
  }
  assert.equal(f.queryClient.getQueryState(creators).isInvalidated, true);
  f.events.length = 0;
  const previous = f.homeDirty;
  f.hooks.useCreatePost().onSuccess(undefined);
  f.hooks.useUpdatePost().onSuccess(undefined);
  f.hooks.useUpdateUser().onSuccess(undefined);
  assert.equal(f.homeDirty, previous, "Unconfirmed post writes must not mark public content dirty");
  assert.deepEqual(f.events, []);
});

test("comment writes invalidate that post's count for guests and users without invalidating unrelated posts", async (t) => {
  const f = await fixture(t), client = f.queryClient;
  const guest = ["commentCount", "", "post"], signed = ["commentCount", "viewer", "post"], other = ["commentCount", "", "other"];
  for (const key of [guest, signed, other]) client.setQueryData(key, { count: 0 });
  await f.social.useCreateComment("post").onSuccess({ $id: "comment" });
  assert.equal(client.getQueryState(guest).isInvalidated, true);
  assert.equal(client.getQueryState(signed).isInvalidated, true);
  assert.equal(client.getQueryState(other).isInvalidated, false);
  for (const key of [guest, signed]) client.setQueryData(key, { count: 1 });
  await f.social.useDeleteComment("post").onSuccess({ commentId: "comment" });
  assert.equal(client.getQueryState(guest).isInvalidated, true);
  assert.equal(client.getQueryState(signed).isInvalidated, true);
});
