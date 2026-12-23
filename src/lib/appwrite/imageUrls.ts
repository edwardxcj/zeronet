const transformationParameters = [
  "width",
  "height",
  "gravity",
  "quality",
  "borderWidth",
  "borderColor",
  "borderRadius",
  "opacity",
  "rotation",
  "background",
  "output",
];

// Legacy records contain preview URLs, which require paid image transformations.
// Serve their original files while preserving project and access parameters.
export function getFileViewUrl(imageUrl: string, endpoint: string): string {
  try {
    const url = new URL(imageUrl);
    const base = new URL(endpoint);
    const basePath = base.pathname.replace(/\/+$/, "");
    const legacyPath = url.pathname.startsWith("/v1/") ? url.pathname.slice(3) : "";
    const legacyAsset = /^\/storage\/buckets\/[^/]+\/files\/[^/]+\/(?:preview|view|download)$/.test(legacyPath) ||
      /^\/avatars\/[^/]+(?:\/[^/]+)*$/.test(legacyPath);
    let migrated = false;
    // Only this verified old-host -> regional-host mapping is authorized. Never
    // send another project's/custom host URLs to the configured endpoint.
    if (base.origin === "https://fra.cloud.appwrite.io" && basePath === "/v1" &&
      url.origin === "https://cloud.appwrite.io" && !url.username && !url.password && legacyAsset) {
      url.host = base.host;
      migrated = true;
    }

    if (
      url.origin !== base.origin ||
      !url.pathname.startsWith(`${basePath}/`) ||
      !/^\/storage\/buckets\/[^/]+\/files\/[^/]+\/preview$/.test(
        url.pathname.slice(basePath.length)
      )
    ) {
      return migrated ? url.toString() : imageUrl;
    }

    url.pathname = url.pathname.replace(/\/preview$/, "/view");
    transformationParameters.forEach((parameter) => {
      url.searchParams.delete(parameter);
    });

    return url.toString();
  } catch {
    return imageUrl;
  }
}

function normalizeMedia(value: unknown, endpoint: string): unknown {
  let media = value;
  if (typeof value === "string") {
    try { media = JSON.parse(value); } catch { return value; }
  }
  if (!Array.isArray(media)) return value;
  let changed = false;
  const normalized = media.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item) ||
      !["image", "video"].includes(item.type) || typeof item.fileId !== "string" || typeof item.url !== "string") return item;
    const result = { ...item };
    for (const key of ["url", "posterUrl"]) {
      if (typeof item[key] !== "string") continue;
      const url = getFileViewUrl(item[key], endpoint);
      if (url !== item[key]) { result[key] = url; changed = true; }
    }
    return result;
  });
  if (!changed) return value;
  return typeof value === "string" ? JSON.stringify(normalized) : normalized;
}

// Appwrite relationships nest images in creators, posts, likes, and saved posts.
// Normalize copies before they reach the UI, without migrating stored records.
export function normalizeImageUrls<T>(value: T, endpoint: string): T {
  if (Array.isArray(value)) {
    return value.map((item) => normalizeImageUrls(item, endpoint)) as T;
  }

  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        key === "imageUrl" && typeof item === "string"
          ? getFileViewUrl(item, endpoint)
          : key === "media" ? normalizeMedia(item, endpoint) : normalizeImageUrls(item, endpoint),
      ])
    ) as T;
  }

  return value;
}
