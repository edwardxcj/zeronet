import { AppwriteException, Client, type Payload } from "appwrite";

type CookieMap = Record<string, unknown>;
type CookieState = {
  all: CookieMap;
  project: Record<string, string>;
  signature: string;
  storedSignature: string;
  fallbackMode: boolean;
  storage?: Storage;
};

function cookieMap(value: string | null): CookieMap | undefined {
  if (!value) return undefined;
  try {
    const decoded: unknown = JSON.parse(value);
    if (Array.isArray(decoded) && decoded.length === 0) return {};
    if (decoded && typeof decoded === "object" && !Array.isArray(decoded)) return decoded as CookieMap;
  } catch { /* A malformed cookie value must never become a request header. */ }
  return undefined;
}

function sessionKeys(project: string) {
  return [`a_session_${project}`, `a_session_${project}_legacy`];
}

function projectState(all: CookieMap, keys: string[]) {
  const project: Record<string, string> = {};
  let fallbackMode = false;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(all, key)) continue;
    fallbackMode = true;
    const value = all[key];
    if (typeof value === "string") project[key] = value;
  }
  return { project, fallbackMode, signature: JSON.stringify(keys.map((key) => [key, all[key] ?? null])) };
}

function queryParameters(url: URL, data: Payload, prefix = "") {
  for (const [key, value] of Object.entries(data)) {
    const name = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) queryParameters(url, value, name);
    else url.searchParams.append(name, String(value));
  }
}

// Appwrite's Web SDK normally sends both a browser cookie and cookieFallback.
// An expired browser cookie can override a newly created fallback session. Use
// one session source once this project has a fallback, while retaining the SDK's
// services, request encoding and errors. No global fetch or other clients change.
export class SessionClient extends Client {
  private revisions = new Map<string, number>();
  private volatile = new Map<string, { project: Record<string, string>; storedSignature: string }>();

  private readCookies(projectId: string): CookieState {
    const keys = sessionKeys(projectId);
    let storage: Storage | undefined;
    let all: CookieMap = {};
    try {
      if (typeof window !== "undefined") storage = window.localStorage;
      all = cookieMap(storage?.getItem("cookieFallback") ?? null) ?? {};
    } catch { storage = undefined; }
    const stored = projectState(all, keys);
    const volatile = this.volatile.get(projectId);
    if (volatile && (!storage || volatile.storedSignature === stored.signature)) {
      all = { ...all, ...volatile.project };
      for (const key of keys) if (!(key in volatile.project)) delete all[key];
    } else if (volatile) this.volatile.delete(projectId);
    const current = projectState(all, keys);
    return { ...current, all, storedSignature: stored.signature, storage };
  }

  private saveCookies(projectId: string, initial: CookieState, revision: number, update: CookieMap) {
    if ((this.revisions.get(projectId) ?? 0) !== revision) return false;
    const current = this.readCookies(projectId);
    if (current.signature !== initial.signature) return false;
    const keys = sessionKeys(projectId);
    const project: Record<string, string> = {};
    for (const key of keys) {
      const value = update[key];
      if (typeof value === "string" && value) project[key] = value;
    }
    // Keep an empty primary key after logout. It is a non-credential sentinel
    // which prevents a reload from reviving an older HttpOnly browser session.
    if (!Object.keys(project).length) project[keys[0]] = "";
    const merged = { ...current.all };
    for (const key of keys) delete merged[key];
    Object.assign(merged, project);
    try {
      if (!current.storage) throw new Error("Storage unavailable");
      current.storage.setItem("cookieFallback", JSON.stringify(merged));
      this.volatile.delete(projectId);
    } catch {
      this.volatile.set(projectId, { project, storedSignature: current.storedSignature });
    }
    return true;
  }

  override async call(method: string, url: URL, headers: Record<string, string> = {}, params: Payload = {}): ReturnType<Client["call"]> {
    const endpoint = new URL(this.config.endpoint);
    const basePath = endpoint.pathname.replace(/\/+$/, "");
    if (url.origin !== endpoint.origin || !url.pathname.startsWith(`${basePath}/`)) {
      throw new AppwriteException("Invalid Appwrite request destination.", 400);
    }
    const verb = method.toUpperCase();
    const projectId = this.config.project;
    const signIn = verb === "POST" && url.pathname === `${basePath}/account/sessions/email`;
    const signOut = verb === "DELETE" && url.pathname === `${basePath}/account/sessions/current`;
    if (signIn || signOut) this.revisions.set(projectId, (this.revisions.get(projectId) ?? 0) + 1);
    const revision = this.revisions.get(projectId) ?? 0;
    const initial = this.readCookies(projectId);
    const requestHeaders = new Headers({ ...this.headers, ...headers });
    requestHeaders.delete("X-Fallback-Cookies");
    if (signIn || initial.fallbackMode) {
      for (const key of ["Cookie", "Authorization", "X-Appwrite-JWT", "X-Appwrite-Session", "X-Appwrite-Key"]) requestHeaders.delete(key);
    }
    if (!signIn && initial.fallbackMode) {
      const cookies = Object.fromEntries(Object.entries(initial.project).filter(([, value]) => !!value));
      if (Object.keys(cookies).length) requestHeaders.set("X-Fallback-Cookies", JSON.stringify(cookies));
    }
    const options: RequestInit = {
      method: verb,
      headers: requestHeaders,
      credentials: signIn || initial.fallbackMode ? "omit" : "include",
      redirect: "error",
    };
    const destination = new URL(url);
    if (verb === "GET") queryParameters(destination, params);
    else if (requestHeaders.get("content-type") === "application/json") options.body = JSON.stringify(params);
    else if (requestHeaders.get("content-type") === "multipart/form-data") {
      const form = new FormData();
      for (const [key, value] of Object.entries(params)) {
        const append = (name: string, item: unknown) => form.append(name, item instanceof Blob ? item : String(item));
        if (Array.isArray(value)) value.forEach((item) => append(`${key}[]`, item));
        else append(key, value);
      }
      options.body = form;
      requestHeaders.delete("content-type");
    }
    try {
      const response = await fetch(destination, options);
      const data: unknown = response.headers.get("content-type")?.includes("application/json")
        ? await response.json() : { message: await response.text() };
      if (!response.ok) {
        if (signOut && response.status === 401) this.saveCookies(projectId, initial, revision, {});
        const detail = data && typeof data === "object" ? data as Record<string, unknown> : {};
        throw new AppwriteException(typeof detail.message === "string" ? detail.message : "The Appwrite request failed.",
          response.status, typeof detail.type === "string" ? detail.type : "", JSON.stringify(data));
      }
      const fallback = cookieMap(response.headers.get("X-Fallback-Cookies"));
      if (signIn && !sessionKeys(projectId).some((key) => typeof fallback?.[key] === "string" && fallback[key])) {
        throw new AppwriteException("Your session could not be saved. Please try again.", 500, "session_persistence_failed");
      }
      if (signOut) this.saveCookies(projectId, initial, revision, {});
      else if (fallback) {
        const saved = this.saveCookies(projectId, initial, revision, fallback);
        if (signIn && !saved) {
          throw new AppwriteException("Your session changed in another tab. Please try again.", 409, "session_changed");
        }
      }
      return data;
    } catch (error) {
      if (error instanceof AppwriteException) throw error;
      throw new AppwriteException(error instanceof Error ? error.message : "The Appwrite request failed.");
    }
  }
}
