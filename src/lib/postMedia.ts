export type PostMediaItem = {
  type: "image" | "video";
  fileId: string;
  url: string;
  mimeType: string;
  posterId?: string;
  posterUrl?: string;
  duration?: number;
};

export const MAX_IMAGES = 6;
export const MAX_VIDEO_SECONDS = 60;
export const MAX_IMAGE_BYTES = 7_000_000;
export const MAX_VIDEO_BYTES = 30_000_000;

export class MediaValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MediaValidationError";
  }
}

const imageTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const videoTypes = new Set(["video/mp4", "video/webm"]);

export function validateMediaFiles(files: readonly File[]) {
  if (files.length > MAX_IMAGES) throw new MediaValidationError(`Choose up to ${MAX_IMAGES} photos, or one video.`);
  for (const file of files) {
    if (!(file instanceof File) || file.size === 0) throw new MediaValidationError("Choose a media file that is not empty.");
    if (!imageTypes.has(file.type) && !videoTypes.has(file.type)) {
      throw new MediaValidationError("Choose JPG, PNG, WebP or GIF photos, or an MP4 or WebM video.");
    }
  }
  const videos = files.filter((file) => videoTypes.has(file.type));
  if (videos.length && files.length !== 1) throw new MediaValidationError("Choose photos or one video for each post. They cannot be mixed.");
  if (files.some((file) => file.size > (videoTypes.has(file.type) ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES))) {
    throw new MediaValidationError(`Photos must be 7 MB or smaller. Videos must be 30 MB or smaller and up to ${MAX_VIDEO_SECONDS} seconds.`);
  }
}

function safeUrl(value: unknown): string | undefined {
  if (value instanceof URL) value = value.href;
  if (typeof value !== "string" || !value) return undefined;
  try {
    const url = new URL(value, "https://zeronet.vercel.app");
    return ["http:", "https:", "blob:"].includes(url.protocol) ? value : undefined;
  } catch { return undefined; }
}

export function getPostMedia(post: { [key: string]: unknown; media?: unknown; imageId?: unknown; imageUrl?: unknown } | null | undefined): PostMediaItem[] {
  if (!post) return [];
  let values = post.media;
  if (typeof values === "string") {
    try { values = JSON.parse(values); } catch { values = undefined; }
  }
  if (Array.isArray(values)) {
    const media: PostMediaItem[] = [];
    for (const item of values.slice(0, MAX_IMAGES)) {
      if (!item || typeof item !== "object") continue;
      const url = safeUrl(item.url);
      if (!url || !["image", "video"].includes(item.type) || typeof item.fileId !== "string") continue;
      media.push({
        type: item.type, fileId: item.fileId, url,
        mimeType: typeof item.mimeType === "string" ? item.mimeType : "",
        ...(typeof item.posterId === "string" ? { posterId: item.posterId } : {}),
        ...(safeUrl(item.posterUrl) ? { posterUrl: safeUrl(item.posterUrl) } : {}),
        ...(typeof item.duration === "number" && Number.isFinite(item.duration) ? { duration: item.duration } : {}),
      });
    }
    if (media.length) return media;
  }
  const url = safeUrl(post.imageUrl);
  return url ? [{ type: "image", fileId: typeof post.imageId === "string" ? post.imageId : "", url, mimeType: "image/jpeg" }] : [];
}

export function prepareVideo(file: File): Promise<{ poster: File; duration: number }> {
  validateMediaFiles([file]);
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    let finished = false;
    let duration = 0;
    let target = 0;
    const cleanup = () => {
      clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    };
    const fail = (message: string) => {
      if (finished) return;
      finished = true;
      cleanup();
      reject(new MediaValidationError(message));
    };
    const capture = () => {
      if (finished || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
      const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) { fail("Couldn’t create a video cover. Try again or choose another video."); return; }
      try {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => {
          if (finished) return;
          if (!blob) { fail("Couldn’t create a video cover. Choose another video."); return; }
          finished = true;
          cleanup();
          resolve({ poster: new File([blob], "video-cover.jpg", { type: "image/jpeg" }), duration });
        }, "image/jpeg", 0.85);
      } catch { fail("Couldn’t read this video. Try an MP4 or WebM video that plays on this device."); }
    };
    const timer = setTimeout(() => fail("Couldn’t read this video. Try an MP4 or WebM video that plays on this device."), 20_000);
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    video.onloadedmetadata = () => {
      duration = video.duration;
      if (!Number.isFinite(duration) || duration <= 0) { fail("This video could not be read. Choose another MP4 or WebM video."); return; }
      if (duration > MAX_VIDEO_SECONDS + 0.05) { fail(`Videos must be ${MAX_VIDEO_SECONDS} seconds or shorter.`); return; }
      target = Math.min(1, duration / 4);
      video.currentTime = target;
    };
    video.onloadeddata = () => { if (target === 0) capture(); };
    video.onseeked = capture;
    video.onerror = () => fail("This video cannot play on this device. Choose another MP4 or WebM video.");
    video.src = url;
    video.load();
  });
}
