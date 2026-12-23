import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, UploadCloud, X } from "lucide-react";
import { useDropzone, type FileRejection } from "react-dropzone";

import {
  MAX_IMAGES,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  MAX_VIDEO_SECONDS,
  validateMediaFiles,
  type PostMediaItem,
} from "@/lib/postMedia";
import { postSaveErrorMessage } from "@/lib/postErrors";
import { appwriteMediaCrossOrigin } from "@/lib/publicMedia";
import { Button } from "../ui/button";

type FileUploaderProps = {
  fieldChange: (files: File[]) => void;
  mediaUrl?: string;
  currentMedia?: PostMediaItem[];
  files: File[];
  disabled?: boolean;
};

const mediaLimits = `Up to ${MAX_IMAGES} photos (${MAX_IMAGE_BYTES / 1_000_000} MB each), or one video (${MAX_VIDEO_BYTES / 1_000_000} MB, ${MAX_VIDEO_SECONDS} seconds).`;
const fileSize = (bytes: number) => bytes < 1_000_000
  ? `${Math.max(1, Math.round(bytes / 1000))} KB`
  : `${(bytes / 1_000_000).toFixed(1)} MB`;

function rejectionMessage(rejections: FileRejection[]) {
  if (rejections.some(({ errors }) => errors.some(({ code }) => code === "too-many-files"))) {
    return `Choose up to ${MAX_IMAGES} photos, or one video.`;
  }
  if (rejections.some(({ errors }) => errors.some(({ code }) => code === "file-too-large"))) return mediaLimits;
  return "Choose JPG, PNG, WebP or GIF photos, or an MP4 or WebM video. Files must not be empty.";
}

const FileUploader = ({ fieldChange, mediaUrl, currentMedia, files, disabled = false }: FileUploaderProps) => {
  const [previews, setPreviews] = useState<Map<File, string>>(new Map());
  const [selectionError, setSelectionError] = useState("");
  const objectUrls = useRef(new Map<File, string>());
  const disabledRef = useRef(disabled);
  const filesRef = useRef(files);
  const helpId = useId();
  disabledRef.current = disabled;
  filesRef.current = files;
  const selectedVideo = files.some((file) => file.type.startsWith("video/"));
  const existingMedia = currentMedia ?? (mediaUrl
    ? [{ type: "image" as const, fileId: "", url: mediaUrl, mimeType: "image/jpeg" }]
    : []);

  useEffect(() => {
    const active = new Set(files);
    let changed = false;
    for (const [file, url] of objectUrls.current) {
      if (!active.has(file)) {
        URL.revokeObjectURL(url);
        objectUrls.current.delete(file);
        changed = true;
      }
    }
    for (const file of files) {
      if (!objectUrls.current.has(file)) {
        objectUrls.current.set(file, URL.createObjectURL(file));
        changed = true;
      }
    }
    if (changed) setPreviews(new Map(objectUrls.current));
  }, [files]);

  useEffect(() => {
    const urls = objectUrls.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  const onDrop = useCallback((accepted: File[], rejected: FileRejection[]) => {
    // A picker opened earlier must not change a form whose upload has started.
    if (disabledRef.current) return;
    if (rejected.length) { setSelectionError(rejectionMessage(rejected)); return; }
    if (!accepted.length) return;
    const previous = filesRef.current;
    const next = previous.some((file) => file.type.startsWith("video/"))
      ? accepted
      : [...previous, ...accepted];
    try {
      validateMediaFiles(next);
      setSelectionError("");
      fieldChange(next);
    } catch (error) {
      setSelectionError(postSaveErrorMessage(error, "Create"));
    }
  }, [fieldChange]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    useFsAccessApi: false,
    disabled,
    multiple: true,
    maxFiles: MAX_IMAGES,
    minSize: 1,
    maxSize: MAX_VIDEO_BYTES,
    accept: {
      "image/jpeg": [".jpg", ".jpeg"],
      "image/png": [".png"],
      "image/webp": [".webp"],
      "image/gif": [".gif"],
      "video/mp4": [".mp4"],
      "video/webm": [".webm"],
    },
  });

  const changeFiles = (next: File[]) => {
    if (disabledRef.current) return;
    setSelectionError("");
    fieldChange(next);
  };
  const movePhoto = (index: number, direction: -1 | 1) => {
    if (disabledRef.current) return;
    const next = [...filesRef.current];
    const target = index + direction;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    changeFiles(next);
  };

  return (
    <div className="flex w-full flex-col gap-4 rounded-xl border border-dark-4 bg-dark-3 p-4 sm:p-5">
      <div
        {...getRootProps()}
        role="button"
        aria-label={files.length ? selectedVideo ? "Replace video" : "Add photos" : existingMedia.length ? "Replace current media" : "Choose photos or a video"}
        aria-describedby={helpId}
        aria-disabled={disabled}
        className={`flex flex-col items-center gap-3 rounded-xl border-2 border-dashed p-6 text-center outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
          disabled ? "cursor-wait opacity-60 border-dark-4" : isDragActive ? "cursor-pointer border-primary-500 bg-dark-2" : "cursor-pointer border-dark-4 hover:border-primary-500"
        }`}
      >
        <input {...getInputProps()} aria-label="Choose photos or an MP4 or WebM video" />
        <UploadCloud aria-hidden="true" size={32} className="text-light-3" />
        <p className="base-medium text-light-2">
          {isDragActive ? "Drop your files here" : files.length ? selectedVideo ? "Click or drop files to replace this video" : "Click or drop more photos here" : existingMedia.length ? "Click or drop files to replace current media" : "Drop photos or a video here"}
        </p>
        <span className="rounded-lg bg-dark-4 px-4 py-2 small-medium text-light-1">Select files</span>
        <p id={helpId} className="small-regular max-w-md text-light-3">
          {mediaLimits} MP4 is recommended. Photos and videos cannot be mixed.
        </p>
      </div>

      {selectionError && <p role="alert" className="small-regular text-red-400">{selectionError}</p>}

      {files.length > 0 ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="small-medium text-light-2">{selectedVideo ? "Selected video" : `${files.length} of ${MAX_IMAGES} photos`}</p>
            <Button type="button" variant="ghost" size="sm" disabled={disabled}
              onKeyDown={(event) => event.stopPropagation()}
              onClick={(event) => { event.stopPropagation(); changeFiles([]); }}>
              {existingMedia.length ? "Use current media" : "Clear selection"}
            </Button>
          </div>
          <ol aria-label={selectedVideo ? "Selected video" : "Photos in publishing order"} className={`grid gap-4 ${selectedVideo ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"}`}>
            {files.map((file, index) => {
              const video = file.type.startsWith("video/");
              const url = previews.get(file);
              return (
                <li key={url ? `${url}:${files.slice(0, index).filter((selected) => selected === file).length}` : `pending-${index}`} className="min-w-0 overflow-hidden rounded-xl border border-dark-4 bg-dark-2">
                  <div className={`flex items-center justify-center bg-black ${video ? "aspect-video max-h-96" : "aspect-square"}`}>
                    {url && (video
                      ? <video src={url} controls playsInline preload="metadata" aria-label={`Preview of ${file.name}`} className="h-full w-full object-contain" />
                      : <img src={url} alt={`Selected photo ${index + 1}: ${file.name}`} className="h-full w-full object-cover" />)}
                  </div>
                  <div className="flex flex-col gap-2 p-3">
                    <p className="truncate small-medium text-light-2" title={file.name}>{file.name}</p>
                    <p className="subtle-semibold text-light-3">{video ? "Video" : `Photo ${index + 1}`} · {fileSize(file.size)}</p>
                    <div className="flex items-center justify-between gap-2">
                      {!video && (
                        <div className="flex gap-1">
                          <Button type="button" variant="ghost" size="icon" disabled={disabled || index === 0} aria-label={`Move photo ${index + 1} left`}
                            onKeyDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); movePhoto(index, -1); }}>
                            <ArrowLeft aria-hidden="true" size={18} />
                          </Button>
                          <Button type="button" variant="ghost" size="icon" disabled={disabled || index === files.length - 1} aria-label={`Move photo ${index + 1} right`}
                            onKeyDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); movePhoto(index, 1); }}>
                            <ArrowRight aria-hidden="true" size={18} />
                          </Button>
                        </div>
                      )}
                      <Button type="button" variant="ghost" size="icon" disabled={disabled} aria-label={video ? "Remove video" : `Remove photo ${index + 1}`}
                        onKeyDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); changeFiles(filesRef.current.filter((_, position) => position !== index)); }}>
                        <X aria-hidden="true" size={18} />
                      </Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
          {!selectedVideo && <p className="small-regular text-light-3">The first photo is your cover. Use the arrows to reorder. Clear the selection to switch to a video.</p>}
          {existingMedia.length > 0 && <p className="small-regular text-light-3">These files will replace all current media when you save.</p>}
        </>
      ) : existingMedia.length > 0 ? (
        <div className="flex flex-col gap-3">
          <p className="small-medium text-light-2">Current media</p>
          <div className={`grid gap-3 ${existingMedia.some((item) => item.type === "video") ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"}`}>
            {existingMedia.map((item, index) => item.type === "video"
              ? <video key={`${item.fileId}:${index}`} crossOrigin={appwriteMediaCrossOrigin(item.url)} src={item.url} poster={item.posterUrl} controls playsInline preload="metadata" aria-label="Current post video" className="max-h-96 w-full rounded-xl bg-black" />
              : <img key={`${item.fileId}:${index}`} crossOrigin={appwriteMediaCrossOrigin(item.url)} src={item.url} alt={`Current photo ${index + 1}`} className="aspect-square w-full rounded-xl object-cover" />)}
          </div>
          <p className="small-regular text-light-3">Your current media stays unless you select replacement files.</p>
        </div>
      ) : null}
    </div>
  );
};

export default FileUploader;
