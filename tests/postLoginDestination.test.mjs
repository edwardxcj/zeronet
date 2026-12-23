import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/postLoginDestination.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022,
} });
const { postLoginDestination, safeReturnTo, publicBrowseDestination, authPageUrl } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);

test("login returns to public and private local destinations including linked comments", () => {
  for (const from of ["/", "/explore?q=night", "/all-users", "/posts/6af54191c0909efdff9b?comment=abc#comments",
    "/profile/user-1", "/profile/user-1/liked-posts", "/saved", "/notifications", "/create-post", "/update-post/post-1", "/update-profile/user-1"]) {
    assert.equal(postLoginDestination({ from }), from);
  }
});

test("external, malformed, encoded and authentication-loop redirects return safely to Home", () => {
  for (const from of ["https://example.com", "//example.com/posts/abc", "/\\example.com/posts/abc", "/%5cexample.com", "javascript:alert(1)",
    "/posts/%2F%2Fexample.com", "/sign-in", "/sign-up?complete=1", "/forgot-password", "/reset-password", "/unknown", "/posts/abc\n", "/saved\u0000", "", null]) {
    assert.equal(postLoginDestination({ from }), "/", JSON.stringify(from));
    assert.equal(safeReturnTo(from), undefined, JSON.stringify(from));
  }
  assert.equal(safeReturnTo("/" + "x".repeat(2048)), undefined);
  for (const state of [undefined, null, "bad", {}, { from: {} }]) assert.equal(postLoginDestination(state), "/");
});

test("password recovery links keep a validated return path across page reloads", () => {
  const destination = "/posts/post-1?comment=reply-1#comments";
  const url = authPageUrl("/forgot-password", destination);
  assert.equal(postLoginDestination(null, new URL(url, "https://zeronet.vercel.app").search), destination);
  assert.equal(postLoginDestination(null, "?returnTo=https%3A%2F%2Fexample.com"), "/");
  assert.equal(postLoginDestination({ from: "/saved" }, "?returnTo=%2Fexplore"), "/saved");
  assert.equal(publicBrowseDestination("/saved"), "/");
  assert.equal(publicBrowseDestination(destination), destination);
});
