import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { QueryClient } from "@tanstack/react-query";
import {
  authErrorMessage,
  isAuthPath,
  MissingProfileError,
  ProfileReadError,
  SessionUnavailableError,
  SignupProfileError,
} from "../src/lib/authErrors.ts";
import {
  CompleteProfileValidation,
  ForgotPasswordValidation,
  ResetPasswordValidation,
  SignupValidation,
} from "../src/lib/validation/index.ts";

let fixtureId = 0;

async function loadAuthApi(t, { account = {}, databases = {} } = {}) {
  if (!("window" in globalThis)) {
    globalThis.window = { location: { origin: "https://zeronet.example.test" } };
    t.after(() => { delete globalThis.window; });
  }
  const profile = { $id: "account-1", accountId: "account-1", name: "Test", email: "test@example.test" };
  const config = {
    account: {
      create: async () => ({ ...profile, $id: "account-1" }),
      createEmailSession: async () => ({ $id: "session-1" }),
      get: async () => ({ ...profile, $id: "account-1" }),
      ...account,
    },
    databases: {
      listDocuments: async () => ({ documents: [], total: 0 }),
      createDocument: async (_db, _collection, id, data) => ({ $id: id, ...data }),
      ...databases,
    },
    avatars: { getInitials: () => new URL("https://example.test/avatar.svg") },
    storage: {},
    appwriteConfig: {
      url: "https://example.test/v1",
      databaseId: "database-1",
      userCollectionId: "users-1",
    },
  };
  const key = `__zeronet_auth_fixture_${fixtureId++}`;
  globalThis[key] = config;
  t.after(() => { delete globalThis[key]; });
  const configSource = `
    const config = globalThis[${JSON.stringify(key)}];
    export const { account, databases, avatars, storage, appwriteConfig } = config;
  `;
  const configUrl = `data:text/javascript;base64,${Buffer.from(configSource).toString("base64")}`;
  const socialUrl = `data:text/javascript;base64,${Buffer.from(
    'export function setPostLike() { throw new Error("Unexpected social call in an auth test"); }'
  ).toString("base64")}`;
  const apiUrl = new URL("../src/lib/appwrite/api.ts", import.meta.url);
  const source = await readFile(apiUrl, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  });
  const executable = outputText.replace(/from "([^"]+)"/g, (_match, specifier) => {
    if (specifier === "./config") return `from "${configUrl}"`;
    if (specifier === "./social") return `from "${socialUrl}"`;
    if (specifier === "appwrite") {
      return `from "${new URL("../node_modules/appwrite/dist/esm/sdk.js", import.meta.url)}"`;
    }
    if (!specifier.startsWith(".")) throw new Error(`Unexpected import ${specifier}`);
    return `from "${new URL(`${specifier}.ts`, apiUrl)}"`;
  });
  return import(`data:text/javascript;base64,${Buffer.from(executable).toString("base64")}`);
}

test("failed login rejects the real error and shows a safe actionable message", async (t) => {
  const failure = { code: 401, type: "user_invalid_credentials", message: "private upstream details" };
  const api = await loadAuthApi(t, {
    account: { createEmailSession: async () => { throw failure; } },
  });
  await assert.rejects(api.signInAccount({ email: "a@example.test", password: "incorrect" }),
    (error) => error === failure);
  const message = authErrorMessage(failure, "signin");
  assert.match(message, /email or password/i);
  assert.doesNotMatch(message, /private upstream/);
});

function fallbackStorageFixture(t) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  const values = new Map([["cookieFallback", "obsolete-session"], ["unrelated-preference", "keep"]]);
  const removed = [];
  const localStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => { removed.push(key); values.delete(key); },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { origin: "https://zeronet.example.test" }, localStorage },
  });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
    else delete globalThis.window;
  });
  return { values, removed, localStorage };
}

test("session conflicts and persistence errors show recovery instructions without suggesting a missing profile", () => {
  const changed = authErrorMessage({ code: 409, type: "session_changed" }, "signin");
  const persistence = authErrorMessage({ code: 500, type: "session_persistence_failed" }, "signin");
  assert.match(changed, /another tab.*try again/i);
  assert.match(persistence, /site storage.*try again/i);
  assert.doesNotMatch(changed + persistence, /finish.*profile|password is incorrect/i);
});

test("login recovers a confirmed blocked current session and retries the entered credentials once", async (t) => {
  const fallback = fallbackStorageFixture(t);
  const blocked = { code: 403, type: "user_blocked" };
  const calls = [];
  let attempts = 0;
  const api = await loadAuthApi(t, {
    account: {
      createEmailSession: async (...credentials) => {
        calls.push(["signin", ...credentials]);
        if (++attempts === 1) throw blocked;
        assert.equal(fallback.values.has("cookieFallback"), false);
        return { $id: "valid-session" };
      },
      get: async () => { calls.push(["account"]); throw blocked; },
      deleteSession: async (id) => { calls.push(["logout", id]); return {}; },
    },
  });
  assert.deepEqual(await api.signInAccount({ email: "valid@example.test", password: "valid-password" }), { $id: "valid-session" });
  assert.deepEqual(calls, [
    ["signin", "valid@example.test", "valid-password"], ["account"], ["logout", "current"],
    ["signin", "valid@example.test", "valid-password"],
  ]);
  assert.deepEqual(fallback.removed, ["cookieFallback"]);
  assert.equal(fallback.values.get("unrelated-preference"), "keep");
});

test("a blocked-session logout rejection permits one fallback recovery but never loops around a blocked account", async (t) => {
  const fallback = fallbackStorageFixture(t);
  const blocked = { code: 403, type: "user_blocked" };
  const retriedFailure = { code: 403, type: "user_blocked", message: "still blocked" };
  let attempts = 0;
  let reads = 0;
  let logouts = 0;
  const api = await loadAuthApi(t, {
    account: {
      createEmailSession: async () => { throw ++attempts === 1 ? blocked : retriedFailure; },
      get: async () => { reads++; throw blocked; },
      deleteSession: async (id) => { assert.equal(id, "current"); logouts++; throw blocked; },
    },
  });
  await assert.rejects(api.signInAccount({ email: "blocked@example.test", password: "password" }), (error) => error === retriedFailure);
  assert.equal(attempts, 2);
  assert.equal(reads, 1);
  assert.equal(logouts, 1);
  assert.deepEqual(fallback.removed, ["cookieFallback"]);
});

test("a genuinely blocked requested account with no current session is not retried or cleared", async (t) => {
  const fallback = fallbackStorageFixture(t);
  const blocked = { code: 403, type: "user_blocked" };
  let attempts = 0;
  let logouts = 0;
  const api = await loadAuthApi(t, {
    account: {
      createEmailSession: async () => { attempts++; throw blocked; },
      get: async () => { throw { code: 401, type: "general_unauthorized_scope" }; },
      deleteSession: async () => { logouts++; },
    },
  });
  await assert.rejects(api.signInAccount({ email: "blocked@example.test", password: "password" }), (error) => error === blocked);
  assert.equal(attempts, 1);
  assert.equal(logouts, 0);
  assert.deepEqual(fallback.removed, []);
  assert.equal(fallback.values.get("cookieFallback"), "obsolete-session");
});

test("a healthy current account or an inconclusive session read cannot trigger blocked-session cleanup", async (t) => {
  const fallback = fallbackStorageFixture(t);
  const blocked = { code: 403, type: "user_blocked" };
  for (const current of [
    async () => ({ $id: "healthy-account", email: "other@example.test" }),
    async () => { throw new TypeError("Network unavailable"); },
    async () => { throw { code: 403, type: "unrelated_failure" }; },
  ]) {
    let attempts = 0;
    const api = await loadAuthApi(t, {
      account: {
        createEmailSession: async () => { attempts++; throw blocked; },
        get: current,
        deleteSession: async () => { assert.fail("An unconfirmed blocked session must not be deleted"); },
      },
    });
    await assert.rejects(api.signInAccount({ email: "blocked@example.test", password: "password" }), (error) => error === blocked);
    assert.equal(attempts, 1);
  }
  assert.deepEqual(fallback.removed, []);
});

test("password errors, network failures and unknown login errors never trigger session cleanup or extra attempts", async (t) => {
  const fallback = fallbackStorageFixture(t);
  for (const failure of [
    { code: 401, type: "user_invalid_credentials" },
    new TypeError("Network unavailable"),
    { code: 500, type: "general_unknown" },
    { code: 401, type: "user_blocked" },
  ]) {
    let attempts = 0;
    const api = await loadAuthApi(t, {
      account: {
        createEmailSession: async () => { attempts++; throw failure; },
        get: async () => { assert.fail("An unrelated login failure must not inspect or clear the session"); },
        deleteSession: async () => { assert.fail("An unrelated login failure must not delete the session"); },
      },
    });
    await assert.rejects(api.signInAccount({ email: "test@example.test", password: "password" }), (error) => error === failure);
    assert.equal(attempts, 1);
  }
  assert.deepEqual(fallback.removed, []);
});

test("an unrelated logout failure preserves fallback data and stops credential recovery", async (t) => {
  const fallback = fallbackStorageFixture(t);
  const blocked = { code: 403, type: "user_blocked" };
  const failure = new TypeError("Connection interrupted");
  let attempts = 0;
  const api = await loadAuthApi(t, {
    account: {
      createEmailSession: async () => { attempts++; throw blocked; },
      get: async () => { throw blocked; },
      deleteSession: async () => { throw failure; },
    },
  });
  await assert.rejects(api.signInAccount({ email: "test@example.test", password: "password" }), (error) => error === failure);
  assert.equal(attempts, 1);
  assert.deepEqual(fallback.removed, []);
});

test("blocked-session cleanup does not remove fallback data replaced by another session during logout", async (t) => {
  const fallback = fallbackStorageFixture(t);
  const blocked = { code: 403, type: "user_blocked" };
  let attempts = 0;
  const api = await loadAuthApi(t, {
    account: {
      createEmailSession: async () => {
        if (++attempts === 1) throw blocked;
        return { $id: "valid-session" };
      },
      get: async () => { throw blocked; },
      deleteSession: async () => { fallback.localStorage.setItem("cookieFallback", "new-session"); },
    },
  });
  await api.signInAccount({ email: "test@example.test", password: "password" });
  assert.equal(attempts, 2);
  assert.equal(fallback.values.get("cookieFallback"), "new-session");
  assert.deepEqual(fallback.removed, []);
});

test("a profile write failure preserves the created account and retries only profile setup", async (t) => {
  let accountCreates = 0;
  let writes = 0;
  const api = await loadAuthApi(t, {
    account: { create: async () => {
      accountCreates++;
      return { $id: "account-1", name: "Test", email: "test@example.test" };
    } },
    databases: { createDocument: async (_db, _collection, id, data) => {
      writes++;
      assert.equal(id, "account-1");
      if (writes === 1) throw new TypeError("Network request failed");
      return { $id: id, ...data };
    } },
  });
  const user = { name: "Test", username: "tester", email: "test@example.test", password: "long-password" };
  await assert.rejects(api.createUserAccount(user), (error) =>
    error instanceof SignupProfileError && error.accountId === "account-1");
  const profile = await api.completeSignupProfile(user, "account-1");
  assert.equal(profile.accountId, "account-1");
  assert.equal(accountCreates, 1);
  assert.equal(writes, 2);
});

test("profile retry reuses a committed profile when its earlier response was lost", async (t) => {
  const saved = { $id: "account-1", accountId: "account-1", username: "tester" };
  let writes = 0;
  const api = await loadAuthApi(t, {
    databases: {
      listDocuments: async () => ({ total: 1, documents: [saved] }),
      createDocument: async () => { writes++; throw new Error("unexpected write"); },
    },
  });
  assert.deepEqual(await api.completeSignupProfile({ name: "Test", username: "tester" }), saved);
  assert.equal(writes, 0);
});

test("password recovery uses the exact app origin and SDK 13 confirmation arguments", async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { origin: "https://zeronet.example.test" } },
  });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
    else delete globalThis.window;
  });
  const requests = [];
  const api = await loadAuthApi(t, {
    account: {
      createRecovery: async (...args) => { requests.push(args); },
      updateRecovery: async (...args) => { requests.push(args); },
    },
  });
  await api.requestPasswordRecovery("test@example.test");
  await api.confirmPasswordRecovery("account-1", "secret-1", "new-password", "new-password");
  assert.deepEqual(requests, [
    ["test@example.test", "https://zeronet.example.test/reset-password"],
    ["account-1", "secret-1", "new-password", "new-password"],
  ]);
});

test("unknown recovery emails receive the same success state while transport errors remain errors", async (t) => {
  const api = await loadAuthApi(t, {
    account: { createRecovery: async () => { throw { type: "user_not_found", code: 404 }; } },
  });
  await assert.doesNotReject(api.requestPasswordRecovery("missing@example.test"));
  assert.match(authErrorMessage({ code: 429 }, "recovery"), /wait/i);
  assert.match(authErrorMessage(new TypeError("private details"), "recovery"), /connection/i);
  assert.match(authErrorMessage({ type: "user_invalid_token", code: 401 }, "reset"), /new link/i);
});

test("recovery pages remain public and new passwords must match", () => {
  assert.equal(isAuthPath("/forgot-password"), true);
  assert.equal(isAuthPath("/reset-password/"), true);
  assert.equal(isAuthPath("/RESET-PASSWORD///"), true);
  assert.equal(isAuthPath("/Forgot-Password//"), true);
  assert.equal(isAuthPath("/SIGN-IN///"), true);
  assert.equal(isAuthPath("/profile/account-1"), false);
  assert.equal(isAuthPath("/reset-password/other"), false);
  assert.equal(ForgotPasswordValidation.safeParse({ email: " test@example.test " }).success, true);
  const mismatch = ResetPasswordValidation.safeParse({ password: "long-password", passwordAgain: "different" });
  assert.equal(mismatch.success, false);
  assert.deepEqual(mismatch.error.issues[0].path, ["passwordAgain"]);
  assert.equal(ResetPasswordValidation.safeParse({ password: "short", passwordAgain: "short" }).success, false);
  assert.equal(ResetPasswordValidation.safeParse({ password: "long-password", passwordAgain: "long-password" }).success, true);
  const profile = { name: "Test", username: "tester", email: "test@example.test", password: "" };
  assert.equal(CompleteProfileValidation.safeParse(profile).success, true);
  assert.equal(SignupValidation.safeParse(profile).success, false);
});

test("guest session checks return null without logging expected authentication failures", async (t) => {
  const log = t.mock.method(console, "log", () => {});
  const api = await loadAuthApi(t, {
    account: { get: async () => { throw { code: 401, type: "general_unauthorized_scope" }; } },
  });
  assert.equal(await api.getCurrentUser(), null);
  assert.equal(log.mock.calls.length, 0);
});

test("current-user reads preserve the viewer and any expanded relationship data", async (t) => {
  const profile = {
    $id: "viewer-profile",
    accountId: "account-1",
    name: "Viewer name",
    email: "viewer@example.test",
    imageUrl: "https://example.test/viewer.jpg",
    save: [{
      $id: "save-record-1",
      post: {
        $id: "saved-post-1",
        caption: "A saved photo",
        creator: { $id: "saved-author", name: "Saved author name", imageUrl: "https://example.test/saved-author.jpg" },
      },
    }, { $id: "save-record-deleted", post: null }],
    liked: [{
      $id: "liked-post-1",
      caption: "A liked photo",
      creator: { $id: "liked-author", name: "Liked author name", imageUrl: "https://example.test/liked-author.jpg" },
      likes: ["viewer-profile", "another-profile"],
    }],
  };
  const reads = [];
  const api = await loadAuthApi(t, {
    databases: { listDocuments: async (...args) => {
      reads.push(args);
      return { documents: [structuredClone(profile)], total: 1 };
    } },
  });

  const current = await api.getCurrentUser();
  assert.equal(reads.length, 1);
  const [databaseId, collectionId, queries] = reads[0];
  assert.equal(databaseId, "database-1");
  assert.equal(collectionId, "users-1");
  assert.ok(queries.some((query) => /^equal\("accountId",/.test(query) && query.includes('"account-1"')));
  assert.ok(queries.includes("limit(1)"));
  assert.deepEqual(current, profile);
  assert.equal(current.$id, "viewer-profile");
  assert.equal(current.accountId, "account-1");
  assert.equal(current.save[0].$id, "save-record-1");
  assert.equal(current.save[0].post.creator.name, "Saved author name");
  assert.equal(current.save[0].post.creator.imageUrl, "https://example.test/saved-author.jpg");
  assert.equal(current.save[1].post, null);
  assert.equal(current.liked[0].creator.name, "Liked author name");
  assert.equal(current.liked[0].creator.imageUrl, "https://example.test/liked-author.jpg");
});

test("an authenticated account without a profile still returns null instead of fabricating the viewer", async (t) => {
  const api = await loadAuthApi(t, {
    databases: { listDocuments: async () => ({ documents: [], total: 0 }) },
  });
  assert.equal(await api.getCurrentUser(), null);
});

test("sign-in identity reads select scalar fields without expanding saved and liked relationships", async (t) => {
  const reads = [];
  const profile = { $id: "owner-profile", accountId: "account-1", name: "Owner", username: "owner", email: "owner@example.test" };
  const api = await loadAuthApi(t, {
    databases: { listDocuments: async (...args) => {
      reads.push(args);
      if (!args[2].some((query) => query.startsWith("select("))) throw { code: 500, type: "relationship_expansion_failed" };
      return { documents: [profile], total: 1 };
    } },
  });
  assert.deepEqual(await api.getCurrentIdentityProfile({ requireProfile: true }), profile);
  const selection = reads[0][2].find((query) => query.startsWith("select("));
  assert.ok(selection.includes('"$id"'));
  assert.ok(selection.includes('"accountId"'));
  assert.ok(selection.includes('"email"'));
  assert.doesNotMatch(selection, /save|liked|posts|\*/);
  await assert.rejects(api.getCurrentUser(), (error) => error.type === "relationship_expansion_failed");
});

test("only a verified session with a successful empty profile query offers profile setup", async (t) => {
  const api = await loadAuthApi(t, {
    databases: { listDocuments: async () => ({ documents: [], total: 0 }) },
  });
  await assert.rejects(api.getCurrentIdentityProfile({ requireProfile: true }),
    (error) => error instanceof MissingProfileError && error.accountId === "account-1");
});

test("a lost session after credential submission is reported as a session failure rather than missing profile", async (t) => {
  let profileReads = 0;
  const api = await loadAuthApi(t, {
    account: { get: async () => { throw { code: 401, type: "general_unauthorized_scope" }; } },
    databases: { listDocuments: async () => { profileReads++; return { documents: [], total: 0 }; } },
  });
  await assert.rejects(api.getCurrentIdentityProfile({ requireProfile: true }),
    (error) => error instanceof SessionUnavailableError && !(error instanceof MissingProfileError));
  assert.equal(profileReads, 0);
  assert.match(authErrorMessage(new SessionUnavailableError(), "signin"), /session.*log in again/i);
  assert.doesNotMatch(authErrorMessage(new SessionUnavailableError(), "signin"), /password is incorrect|finish.*profile/i);
});

test("profile permissions, upstream and network failures cannot be mistaken for missing profiles", async (t) => {
  for (const failure of [{ code: 403 }, { code: 500 }, new TypeError("private network detail")]) {
    const api = await loadAuthApi(t, { databases: { listDocuments: async () => { throw failure; } } });
    await assert.rejects(api.getCurrentIdentityProfile({ requireProfile: true }),
      (error) => error instanceof ProfileReadError && !(error instanceof MissingProfileError));
    await assert.rejects(api.getCurrentUser(), (error) => error === failure);
  }
  const message = authErrorMessage(new ProfileReadError(), "signin");
  assert.match(message, /account details.*try logging in again/i);
  assert.doesNotMatch(message, /finish|set up|private network/i);
});

async function authProviderFixture(t, preview = false) {
  const fixture = {
    states: [],
    pending: [],
    navigations: [],
    currentPath: "/",
    queryClient: new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } }),
    deleteSession: async () => ({}),
    getCurrentUser() {
      return new Promise((resolve) => fixture.pending.push(resolve));
    },
  };
  const key = `__zeronet_auth_provider_${fixtureId++}`;
  globalThis[key] = fixture;
  t.after(() => { fixture.cleanup?.(); delete globalThis[key]; });
  const asModule = (source) =>
    `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
  const hooks = asModule(`
    const fixture = globalThis[${JSON.stringify(key)}];
    export const createContext = (initial) => ({ Provider: "auth-provider", initial });
    export const useContext = (context) => context.initial;
    export const useCallback = (callback) => callback;
    export const useRef = (current) => ({ current });
    export const useEffect = (callback) => { fixture.cleanup = callback(); };
    export const useState = (initial) => {
      const index = fixture.states.length;
      fixture.states.push(initial);
      return [initial, (value) => {
        fixture.states[index] = typeof value === "function" ? value(fixture.states[index]) : value;
      }];
    };
  `);
  const router = asModule(`
    const fixture = globalThis[${JSON.stringify(key)}];
    export const useLocation = () => ({ pathname: fixture.currentPath });
    export const useNavigate = () => (...args) => fixture.navigations.push(args);
  `);
  const api = asModule(`
    const fixture = globalThis[${JSON.stringify(key)}];
    export const getCurrentIdentityProfile = (...args) => fixture.getCurrentUser(...args);
  `);
  const query = asModule(`export const useQueryClient = () => globalThis[${JSON.stringify(key)}].queryClient;`);
  const config = asModule(`export const account = { deleteSession: (...args) => globalThis[${JSON.stringify(key)}].deleteSession(...args) };`);
  const source = await readFile(new URL("../src/context/AuthContext.tsx", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });
  const imports = {
    react: hooks,
    "react-router-dom": router,
    "@/lib/appwrite/api": api,
    "@/lib/portfolio": asModule(`export const portfolioPreview = ${preview};`),
    "@/lib/authErrors": new URL("../src/lib/authErrors.ts", import.meta.url).href,
    "@tanstack/react-query": query,
    "@/lib/appwrite/config": config,
    "react/jsx-runtime": new URL("../node_modules/react/jsx-runtime.js", import.meta.url).href,
  };
  const executable = outputText.replace(/from "([^"]+)"/g, (_match, specifier) => {
    assert.ok(imports[specifier], `Unexpected auth provider import ${specifier}`);
    return `from "${imports[specifier]}"`;
  });
  const { AuthProvider } = await import(asModule(executable));
  const element = AuthProvider({ children: null });
  fixture.checkAuthUser = element.props.value.checkAuthUser;
  fixture.signOut = element.props.value.signOut;
  return fixture;
}

test("the embedded home feed does not start an account request", async (t) => {
  const fixture = await authProviderFixture(t, true);
  assert.equal(fixture.pending.length, 0);
  assert.equal(fixture.states[1], false);
  assert.equal(fixture.states[2], false);
});

for (const guestFinishesFirst of [true, false]) {
  test(`an initial guest check cannot override a newer login (${guestFinishesFirst ? "guest first" : "login first"})`, async (t) => {
    const fixture = await authProviderFixture(t);
    assert.equal(fixture.pending.length, 1);
    const loginCheck = fixture.checkAuthUser();
    const profile = { $id: "signed-in", name: "Test", username: "test", email: "test@example.test" };

    if (guestFinishesFirst) {
      fixture.pending[0](null);
      await new Promise(setImmediate);
      assert.equal(fixture.states[2], true);
      assert.equal(fixture.navigations.length, 0);
    }
    fixture.pending[1](profile);
    assert.equal(await loginCheck, true);
    if (!guestFinishesFirst) fixture.pending[0](null);
    await new Promise(setImmediate);

    assert.equal(fixture.states[0].id, profile.$id);
    assert.equal(fixture.states[1], true);
    assert.equal(fixture.states[2], false);
    assert.deepEqual(fixture.navigations, []);
  });
}

test("guest session discovery keeps public browsing in place and removes private cache only", async (t) => {
  const fixture = await authProviderFixture(t);
  fixture.queryClient.setQueryDefaults(["public-feed"], { meta: { public: true } });
  fixture.queryClient.setQueryData(["public-feed"], { posts: ["public-post"] });
  fixture.queryClient.setQueryData(["saved", "old-viewer"], { posts: ["private-post"] });
  fixture.pending[0](null);
  await new Promise(setImmediate);
  assert.equal(fixture.states[1], false);
  assert.equal(fixture.states[2], false);
  assert.deepEqual(fixture.navigations, []);
  assert.deepEqual(fixture.queryClient.getQueryData(["public-feed"]), { posts: ["public-post"] });
  assert.equal(fixture.queryClient.getQueryData(["saved", "old-viewer"]), undefined);
});

test("successful login clears the old viewer cache before exposing the authenticated user", async (t) => {
  const fixture = await authProviderFixture(t);
  fixture.pending[0](null);
  await new Promise(setImmediate);
  fixture.queryClient.setQueryDefaults(["public-feed"], { meta: { public: true } });
  fixture.queryClient.setQueryData(["public-feed"], { posts: ["public-post"] });
  fixture.queryClient.setQueryData(["notifications", "old-viewer"], { private: true });
  const login = fixture.checkAuthUser();
  assert.equal(fixture.states[2], false, "modal login does not unmount public pages behind a loading state");
  fixture.pending[1]({ $id: "new-viewer", name: "New" });
  assert.equal(await login, true);
  assert.equal(fixture.states[0].id, "new-viewer");
  assert.equal(fixture.queryClient.getQueryData(["notifications", "old-viewer"]), undefined);
  assert.deepEqual(fixture.queryClient.getQueryData(["public-feed"]), { posts: ["public-post"] });
  assert.deepEqual(fixture.navigations, []);
});

test("manual identity validation propagates read errors without clearing a verified viewer or private cache", async (t) => {
  const fixture = await authProviderFixture(t);
  fixture.pending[0]({ $id: "viewer", name: "Viewer" });
  await new Promise(setImmediate);
  fixture.queryClient.setQueryData(["saved", "viewer"], { private: true });
  const failure = new ProfileReadError();
  fixture.getCurrentUser = async (options) => {
    assert.deepEqual(options, { requireProfile: true });
    throw failure;
  };
  await assert.rejects(fixture.checkAuthUser({ requireProfile: true }), (error) => error === failure);
  assert.equal(fixture.states[1], true);
  assert.equal(fixture.states[0].id, "viewer");
  assert.deepEqual(fixture.queryClient.getQueryData(["saved", "viewer"]), { private: true });
  assert.deepEqual(fixture.navigations, []);
});

test("manual validation passes the confirmed missing-profile result to the form and clears private identity", async (t) => {
  const fixture = await authProviderFixture(t);
  fixture.pending[0]({ $id: "viewer", name: "Viewer" });
  await new Promise(setImmediate);
  fixture.queryClient.setQueryData(["saved", "viewer"], { private: true });
  const failure = new MissingProfileError("account-1");
  fixture.getCurrentUser = async () => { throw failure; };
  await assert.rejects(fixture.checkAuthUser({ requireProfile: true }), (error) => error === failure);
  assert.equal(fixture.states[1], false);
  assert.equal(fixture.states[0].id, "");
  assert.equal(fixture.queryClient.getQueryData(["saved", "viewer"]), undefined);
  assert.deepEqual(fixture.navigations, []);
});

test("a verified account change clears the previous viewer's private cache even when the new profile read fails", async (t) => {
  const fixture = await authProviderFixture(t);
  fixture.pending[0]({ $id: "profile-a", accountId: "account-a", name: "Account A" });
  await new Promise(setImmediate);
  fixture.queryClient.setQueryDefaults(["public-feed"], { meta: { public: true } });
  fixture.queryClient.setQueryData(["public-feed"], { posts: ["public"] });
  fixture.queryClient.setQueryData(["saved", "profile-a"], { posts: ["private-a"] });
  const failure = new ProfileReadError("account-b");
  fixture.getCurrentUser = async () => { throw failure; };
  await assert.rejects(fixture.checkAuthUser({ requireProfile: true }), (error) => error === failure);
  assert.equal(fixture.states[1], false);
  assert.equal(fixture.states[0].id, "");
  assert.equal(fixture.queryClient.getQueryData(["saved", "profile-a"]), undefined);
  assert.deepEqual(fixture.queryClient.getQueryData(["public-feed"]), { posts: ["public"] });
  assert.deepEqual(fixture.navigations, []);
});

test("logout waits for the server, rejects failures, and keeps session and private cache on failure", async (t) => {
  const fixture = await authProviderFixture(t);
  fixture.pending[0]({ $id: "viewer", name: "Viewer" });
  await new Promise(setImmediate);
  fixture.queryClient.setQueryData(["saved", "viewer"], { private: true });
  let rejectLogout;
  fixture.deleteSession = () => new Promise((_resolve, reject) => { rejectLogout = reject; });
  const logout = fixture.signOut();
  assert.equal(fixture.states[1], true);
  assert.equal(fixture.navigations.length, 0);
  const error = { code: 500 };
  rejectLogout(error);
  await assert.rejects(logout, (received) => received === error);
  assert.equal(fixture.states[1], true);
  assert.deepEqual(fixture.queryClient.getQueryData(["saved", "viewer"]), { private: true });
  assert.deepEqual(fixture.navigations, []);
});

test("logout removes private data, keeps public data, and invalidates overlapping account checks", async (t) => {
  const fixture = await authProviderFixture(t);
  fixture.pending[0]({ $id: "viewer", name: "Viewer" });
  await new Promise(setImmediate);
  fixture.queryClient.setQueryDefaults(["public-feed"], { meta: { public: true } });
  fixture.queryClient.setQueryData(["public-feed"], { posts: ["public"] });
  fixture.queryClient.setQueryData(["saved", "viewer"], { posts: ["private"] });
  const staleCheck = fixture.checkAuthUser();
  let release;
  fixture.deleteSession = () => new Promise((resolve) => { release = resolve; });
  const logout = fixture.signOut();
  assert.equal(fixture.signOut(), logout, "overlapping clicks share one logout");
  fixture.pending[1]({ $id: "viewer", name: "Stale" });
  assert.equal(await staleCheck, false);
  release({});
  await logout;
  assert.equal(fixture.states[1], false);
  assert.equal(fixture.states[0].id, "");
  assert.equal(fixture.queryClient.getQueryData(["saved", "viewer"]), undefined);
  assert.deepEqual(fixture.queryClient.getQueryData(["public-feed"]), { posts: ["public"] });
  assert.deepEqual(fixture.navigations, [["/", { replace: true }]]);
});
