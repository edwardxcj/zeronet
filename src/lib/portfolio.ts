// Set only by the framed homepage bootstrap. Full visits use the normal
// account flow, original media and paginated feed.
export const portfolioPreview = typeof document !== "undefined" &&
  document.documentElement.dataset.portfolio === "true";

export function thumbnail(src: string, width: 96 | 640, storageId: string, projectId: string) {
  try {
    const url = new URL(src);
    const prefix = "/v1/storage/buckets/" + storageId + "/files/";
    if (url.origin !== "https://fra.cloud.appwrite.io" || url.username || url.password ||
        !url.pathname.startsWith(prefix) || !/^[\w.-]+\/view$/.test(url.pathname.slice(prefix.length)) ||
        url.search !== "?project=" + projectId || url.hash) return src;
    return "/_vercel/image?url=" + encodeURIComponent(url.href) + "&w=" + width + "&q=75";
  } catch {
    return src;
  }
}
