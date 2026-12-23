const id = "[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}";
const knownRoute = new RegExp(`^/(?:explore|all-users|saved|notifications|create-post|posts/${id}|profile/${id}(?:/liked-posts)?|update-post/${id}|update-profile/${id})?/?$`, "i");

export function safeReturnTo(value: unknown): string | undefined {
  if (typeof value !== "string" || !value || value.length > 2048 || !value.startsWith("/") ||
    value.startsWith("//") || value.includes("\\") ||
    Array.from(value).some((character) => character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127)) return undefined;
  try {
    const url = new URL(value, "https://zeronet.vercel.app");
    if (url.origin !== "https://zeronet.vercel.app" || !knownRoute.test(url.pathname)) return undefined;
    return url.pathname + url.search + url.hash;
  } catch { return undefined; }
}

export function postLoginDestination(state: unknown, search = ""): string {
  const from = state && typeof state === "object" && "from" in state ? safeReturnTo(state.from) : undefined;
  return from ?? safeReturnTo(new URLSearchParams(search).get("returnTo")) ?? "/";
}

export function publicBrowseDestination(destination: string): string {
  const safe = safeReturnTo(destination) ?? "/";
  const path = new URL(safe, "https://zeronet.vercel.app").pathname;
  return /^\/(?:saved|notifications|create-post|update-post|update-profile)(?:\/|$)/i.test(path) ? "/" : safe;
}

export function authPageUrl(page: "/sign-in" | "/sign-up" | "/forgot-password", destination: string): string {
  return `${page}?returnTo=${encodeURIComponent(safeReturnTo(destination) ?? "/")}`;
}
