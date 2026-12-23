// Public Appwrite media must load independently of a stale cross-site session.
// Leave local previews, icons, and unrelated image hosts in their usual mode.
export function appwriteMediaCrossOrigin(value: unknown): "anonymous" | undefined {
  if (value instanceof URL) value = value.href;
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    if ((url.protocol === "https:" || url.protocol === "http:") &&
      (url.hostname === "cloud.appwrite.io" || url.hostname.endsWith(".cloud.appwrite.io")) &&
      /^\/v1\/(?:storage\/buckets\/|avatars\/)/.test(url.pathname)) {
      return "anonymous";
    }
  } catch { /* Relative/static paths retain their default request mode. */ }
  return undefined;
}
