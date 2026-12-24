export type PublicHomeView = "posts" | "people";

export const PUBLIC_HOME_DIRTY_KEY = "zeronet:public-home-fresh-until:v1";
export const PUBLIC_HOME_DIRTY_MS = 40_000;
export const PUBLIC_HOME_BOOTSTRAP_MAX_AGE_MS = 5_000;
export const PUBLIC_HOME_HEDGE_MS = 600;
export const PUBLIC_HOME_TIMEOUT_MS = 1_500;

type BootstrapEntry = { startedAt: number; promise: Promise<unknown | null> };
declare global {
  interface Window {
    __ZERONET_HOME__?: Partial<Record<PublicHomeView, BootstrapEntry>>;
  }
}

let generation = 0;
let dirtyUntil = 0;

function isDirty() {
  const now = Date.now();
  let stored = 0;
  try {
    if (typeof window !== "undefined") stored = Number(window.localStorage.getItem(PUBLIC_HOME_DIRTY_KEY));
  } catch { /* Private-mode storage can be unavailable; the current tab still works. */ }
  if (Number.isFinite(stored) && stored > now && stored <= now + PUBLIC_HOME_DIRTY_MS) {
    dirtyUntil = Math.max(dirtyUntil, stored);
  }
  return dirtyUntil > now;
}

// Public post/profile writes bypass the CDN for its full possible cache age.
// This marker contains no identity or credentials and also survives a reload.
export function markPublicHomeDirty() {
  generation++;
  dirtyUntil = Date.now() + PUBLIC_HOME_DIRTY_MS;
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(PUBLIC_HOME_DIRTY_KEY, String(dirtyUntil));
    }
  } catch { /* Keep the in-memory marker when storage is blocked. */ }
  if (typeof window !== "undefined") delete window.__ZERONET_HOME__;
}

function takeBootstrap(view: PublicHomeView): BootstrapEntry | undefined {
  if (typeof window === "undefined" || window.location.pathname !== "/") return undefined;
  const entry = window.__ZERONET_HOME__?.[view];
  if (window.__ZERONET_HOME__) delete window.__ZERONET_HOME__[view];
  if (!entry || !Number.isFinite(entry.startedAt) || !entry.promise || typeof entry.promise.then !== "function") return undefined;
  const age = Date.now() - entry.startedAt;
  return age >= 0 && age <= PUBLIC_HOME_BOOTSTRAP_MAX_AGE_MS ? entry : undefined;
}

async function readFresh<T>(fallback: () => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt++) {
    isDirty();
    const beforeGeneration = generation;
    const beforeUntil = dirtyUntil;
    const value = await fallback();
    isDirty();
    if (beforeGeneration === generation && beforeUntil === dirtyUntil) return value;
  }
  throw new Error("Public home content changed while loading. Please try again.");
}

// A fast CDN response wins without an extra Appwrite call. If the cache is slow,
// hedge with the existing reader after 600 ms instead of waiting for two full
// sequential network timeouts. Only validated data can win either path.
export function readPublicHome<T>(view: PublicHomeView, parse: (value: unknown) => T, fallback: () => Promise<T>): Promise<T> {
  if (isDirty()) return readFresh(fallback);
  const initialGeneration = generation;
  const bootstrap = takeBootstrap(view);
  const controller = bootstrap ? undefined : new AbortController();
  const startedAt = bootstrap?.startedAt ?? Date.now();
  const cached = bootstrap?.promise ?? (async () => {
    const response = await fetch("/api/home?view=" + view, {
      credentials: "omit", redirect: "error", signal: controller?.signal,
    });
    if (response.status !== 200) throw new Error("Public home cache unavailable.");
    return response.json() as Promise<unknown>;
  })();

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let cacheFinished = false;
    let fallbackStarted = false;
    let fallbackFailed = false;
    let fallbackError: unknown;

    const finish = (value?: T, error?: unknown, failed = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(hedgeTimer);
      clearTimeout(deadlineTimer);
      controller?.abort();
      if (failed) reject(error);
      else resolve(value as T);
    };
    const startFallback = () => {
      if (settled || fallbackStarted) return;
      fallbackStarted = true;
      void readFresh(fallback).then(
        (value) => finish(value),
        (error: unknown) => {
          fallbackFailed = true;
          fallbackError = error;
          if (cacheFinished) finish(undefined, error, true);
        }
      );
    };
    const cacheFailed = () => {
      if (settled || cacheFinished) return;
      cacheFinished = true;
      controller?.abort();
      startFallback();
      if (fallbackFailed) finish(undefined, fallbackError, true);
    };

    const elapsed = Math.max(0, Date.now() - startedAt);
    const hedgeTimer = setTimeout(startFallback, Math.max(0, PUBLIC_HOME_HEDGE_MS - elapsed));
    const deadlineTimer = setTimeout(cacheFailed, Math.max(0, PUBLIC_HOME_TIMEOUT_MS - elapsed));

    void cached.then((value) => {
      if (settled || cacheFinished) return;
      if (generation !== initialGeneration || isDirty()) {
        cacheFailed();
        return;
      }
      try {
        const parsed = parse(value);
        cacheFinished = true;
        finish(parsed);
      } catch { cacheFailed(); }
    }, cacheFailed);

  });
}
