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

type PreviewResult = "ready" | "error";

// The host may ask before React renders the feed or after a cache hit.
// Keep the first result available to both early and late requests.
export function previewReporter(frame: Window, local: boolean) {
  let parentOrigin: string | undefined;
  let result: PreviewResult | undefined;
  function reply() {
    if (!parentOrigin || !result || frame.location.pathname !== "/") return;
    frame.parent.postMessage({
      type: "portfolio-preview-" + result, project: "zeronet", path: "/",
    }, parentOrigin);
  }
  frame.addEventListener("message", ({ source, origin, data }) => {
    if (source !== frame.parent || frame === frame.parent ||
        data?.type !== "portfolio-preview-request" || data.project !== "zeronet") return;
    const devParent = local && frame.location.origin === "http://127.0.0.1:4331" &&
      origin === "http://127.0.0.1:4321";
    if (!devParent && origin !== "https://changjianxiong.com" && origin !== "https://www.changjianxiong.com") return;
    parentOrigin = origin;
    reply();
  });
  return (status: PreviewResult) => {
    if (result) return;
    result = status;
    reply();
  };
}

// Install before window.load, which can precede the feed's first effect.
export const reportPreview = portfolioPreview
  ? previewReporter(window, import.meta.env.MODE === "preview")
  : undefined;

export function watchFirstPhoto(image: HTMLImageElement, report: (status: PreviewResult) => void) {
  // A hidden preview may be warming up just below the viewport.
  image.loading = "eager";
  const check = () => {
    if (image.complete) report(image.naturalWidth > 0 ? "ready" : "error");
  };
  // Allow FeedImage to replace a failed thumbnail with the original first.
  let timer: number | undefined;
  const onError = () => { timer = window.setTimeout(check, 0); };
  image.addEventListener("load", check);
  image.addEventListener("error", onError);
  check();
  return () => {
    window.clearTimeout(timer);
    image.removeEventListener("load", check);
    image.removeEventListener("error", onError);
  };
}
