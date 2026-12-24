import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

let nextFixture = 0;
async function fixture(t) {
  const f = { auth: { isAuthenticated: false, isLoading: false }, location: { pathname: "/posts/post-1", search: "?comment=reply", hash: "#comments", key: "page-1" },
    slots: [], cursor: 0, effects: [], navigations: [], requests: [] };
  const key = `__auth_gate_${nextFixture++}`;
  globalThis[key] = f;
  t.after(() => { delete globalThis[key]; });
  const module = (source) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
  const hooks = module(`
    const f=globalThis[${JSON.stringify(key)}];
    export const createContext=()=>({Provider:'provider'});
    export const useContext=()=>({requestAuth:(options)=>{f.requests.push(options);return f.auth.isAuthenticated;}});
    export const useCallback=(fn)=>fn;
    export const useMemo=(fn)=>fn();
    export const lazy=()=> 'lazy-form';
    export const Suspense='suspense';
    export const useEffect=(fn)=>{f.effects.push(fn);};
    export const useRef=(initial)=>{const i=f.cursor++;return f.slots[i]??=( {current:initial});};
    export const useState=(initial)=>{const i=f.cursor++;if(!(i in f.slots))f.slots[i]=typeof initial==='function'?initial():initial;return[f.slots[i],value=>{f.slots[i]=typeof value==='function'?value(f.slots[i]):value;}];};
  `);
  const router = module(`const f=globalThis[${JSON.stringify(key)}];export const useLocation=()=>f.location;export const useNavigate=()=>(...args)=>f.navigations.push(args);export const Link='link';export const Outlet='private-outlet';`);
  const auth = module(`export const useUserContext=()=>globalThis[${JSON.stringify(key)}].auth;`);
  const placeholder = module("export default 'placeholder';export const Button='button';export const X='close-icon';export const createPortal=(node)=>node;");
  async function load(path, extra = {}) {
    const { outputText } = ts.transpileModule(await readFile(new URL(path, import.meta.url), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    });
    const imports = { react: hooks, "react-router-dom": router, "react-dom": placeholder, "lucide-react": placeholder,
      "./AuthContext": auth, "@/context/AuthContext": auth,
      "@/_auth/forms/SigninForm": placeholder, "@/_auth/forms/SignupForm": placeholder,
      "@/components/ui/button": placeholder, "@/components/shared/Loader": placeholder,
      "@/lib/postLoginDestination": new URL("../src/lib/postLoginDestination.ts", import.meta.url).href,
      "react/jsx-runtime": new URL("../node_modules/react/jsx-runtime.js", import.meta.url).href, ...extra };
    const executable = outputText.replace(/^import "[^\"]+\.css";?$/gm, "").replace(/from "([^"]+)"/g, (_match, specifier) => {
      assert.ok(imports[specifier], specifier);return `from "${imports[specifier]}"`;
    });
    return import(module(executable));
  }
  const { AuthGateProvider } = await load("../src/context/AuthGateContext.tsx");
  const gateStub = module(`export const useAuthGate=()=>({requestAuth:(options)=>{globalThis[${JSON.stringify(key)}].requests.push(options);return false;}});`);
  const { default: RequireAuth } = await load("../src/_auth/RequireAuth.tsx", { "@/context/AuthGateContext": gateStub });
  f.render = (component, props = {}) => {
    f.cursor = 0; f.effects = [];
    const result = component(props);
    for (const effect of f.effects) effect();
    return result;
  };
  return { f, AuthGateProvider, RequireAuth };
}

test("a guest auth request opens a dialog without replacing the public page or navigating", async (t) => {
  const { f, AuthGateProvider } = await fixture(t);
  const background = { type: "existing-scrolled-page" };
  let tree = f.render(AuthGateProvider, { children: background });
  assert.equal(tree.props.value.requestAuth({ intent: "Log in to like this post." }), false);
  tree = f.render(AuthGateProvider, { children: background });
  assert.equal(tree.props.children[0], background);
  const dialog = tree.props.children[1];
  assert.equal(dialog.props.request.mode, "sign-in");
  assert.equal(dialog.props.request.returnTo, "/posts/post-1?comment=reply#comments");
  dialog.props.onSuccess();
  assert.deepEqual(f.navigations, [], "logging in does not replay a like or change the public route");
});

test("private navigation preserves a safe destination and signup mode, while dismissed requests cannot navigate later", async (t) => {
  const { f, AuthGateProvider } = await fixture(t);
  let tree = f.render(AuthGateProvider);
  tree.props.value.requestAuth({ redirectTo: "/saved", mode: "sign-up" });
  tree = f.render(AuthGateProvider);
  assert.equal(tree.props.children[1].props.request.mode, "sign-up");
  tree.props.children[1].props.onSuccess();
  assert.deepEqual(f.navigations, [["/saved", { replace: true }]]);
  tree = f.render(AuthGateProvider);
  tree.props.value.requestAuth({ redirectTo: "/notifications" });
  tree = f.render(AuthGateProvider);
  const dismissed = tree.props.children[1];
  dismissed.props.onClose();
  dismissed.props.onSuccess();
  assert.equal(f.navigations.length, 1);
});

test("authenticated actions continue immediately and external redirect requests are never used", async (t) => {
  const { f, AuthGateProvider } = await fixture(t);
  f.auth.isAuthenticated = true;
  let tree = f.render(AuthGateProvider);
  assert.equal(tree.props.value.requestAuth(), true);
  assert.equal(f.render(AuthGateProvider).props.children[1], null);
  f.auth.isAuthenticated = false;
  tree = f.render(AuthGateProvider);
  tree.props.value.requestAuth({ redirectTo: "//example.com/private" });
  tree = f.render(AuthGateProvider);
  assert.equal(tree.props.children[1].props.request.redirectTo, undefined);
  tree.props.children[1].props.onSuccess();
  assert.deepEqual(f.navigations, []);
});

test("private routes cannot mount their content until session discovery and authentication complete", async (t) => {
  const { f, RequireAuth } = await fixture(t);
  const guest = f.render(RequireAuth);
  assert.notEqual(guest.type, "private-outlet");
  assert.deepEqual(f.requests, [{ intent: "Log in to continue to this page.", redirectTo: "/posts/post-1?comment=reply#comments" }]);
  f.requests.length = 0;
  f.auth.isLoading = true;
  assert.notEqual(f.render(RequireAuth).type, "private-outlet");
  assert.deepEqual(f.requests, []);
  f.auth = { isLoading: false, isAuthenticated: true };
  assert.equal(f.render(RequireAuth).type, "private-outlet");
  assert.deepEqual(f.requests, []);
});

test("dialog intent fragments become complete login prompts while existing prompts stay intact", async (t) => {
  const { f, AuthGateProvider } = await fixture(t);
  for (const [intent, expected] of [
    ["view your saved posts", "Log in to view your saved posts."],
    ["like this post", "Log in to like this post."],
    [" Follow this creator. ", "Log in to follow this creator."],
    ["Sign in to see posts from people you follow.", "Sign in to see posts from people you follow."],
    ["Log in to continue to this page.", "Log in to continue to this page."],
    [undefined, undefined],
  ]) {
    f.render(AuthGateProvider).props.value.requestAuth({ intent });
    assert.equal(f.render(AuthGateProvider).props.children[1].props.request.intent, expected);
  }
});
