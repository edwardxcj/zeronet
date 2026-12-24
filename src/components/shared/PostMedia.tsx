import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { getPostMedia } from "@/lib/postMedia";
import FeedImage from "./FeedImage";
import { appwriteMediaCrossOrigin } from "@/lib/publicMedia";

type PostMediaProps = {
  post: { [key: string]: unknown; media?: unknown; imageId?: unknown; imageUrl?: unknown };
  className?: string;
  variant?: "feed" | "detail";
  imageLink?: string;
};

const PostMedia = ({ post, className = "", variant = "feed", imageLink }: PostMediaProps) => {
  const { media, imageId, imageUrl } = post;
  const items = useMemo(() => getPostMedia({ media, imageId, imageUrl }), [media, imageId, imageUrl]);
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const touch = useRef<{ x: number; y: number }>();
  const suppressClick = useRef(false);
  const selected = items[Math.min(index, Math.max(0, items.length - 1))];
  useEffect(() => { setIndex(0); setFailed(false); }, [items]);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const stopOtherVideo = (event: Event) => {
      if ((event as CustomEvent).detail !== element) element.pause();
    };
    const observer = typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver(([entry]) => { if (!entry.isIntersecting) element.pause(); }) : undefined;
    observer?.observe(element);
    window.addEventListener("zeronet-video-play", stopOtherVideo);
    return () => { element.pause(); observer?.disconnect(); window.removeEventListener("zeronet-video-play", stopOtherVideo); };
  }, [selected?.url]);
  if (!selected) return null;
  const image = <FeedImage size={640} original={variant === "detail" || selected.mimeType === "image/gif"} src={selected.url} alt={`Post photo ${index + 1} of ${items.length}`} loading="lazy" className="h-full w-full object-contain" />;
  const arrowClass = "absolute top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur-sm transition hover:bg-black/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 disabled:invisible";
  return (
    <div className={`${variant === "detail" ? "post_details-img" : "post-card_img"} relative min-w-0 shrink-0 overflow-hidden bg-dark-1 ${className}`}
      role={items.length > 1 ? "group" : undefined} aria-label={items.length > 1 ? "Post photos" : undefined}
      onTouchStart={(event) => {
        if (selected.type !== "image") return;
        touch.current = { x: event.touches[0].clientX, y: event.touches[0].clientY };
        suppressClick.current = false;
      }}
      onTouchEnd={(event) => {
        if (!touch.current || items.length < 2) return;
        const dx = event.changedTouches[0].clientX - touch.current.x;
        const dy = event.changedTouches[0].clientY - touch.current.y;
        touch.current = undefined;
        if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) {
          suppressClick.current = true;
          setIndex((current) => Math.max(0, Math.min(items.length - 1, current + (dx < 0 ? 1 : -1))));
        }
      }}
      onClickCapture={(event) => { if (suppressClick.current) { event.preventDefault(); suppressClick.current = false; } }}>
      {selected.type === "video" ? <>
        <video key={selected.url} ref={video} crossOrigin={appwriteMediaCrossOrigin(selected.url)} src={selected.url} poster={selected.posterUrl} controls playsInline muted preload="none" aria-label="Post video" className="h-full w-full object-contain"
          onPlay={() => window.dispatchEvent(new CustomEvent("zeronet-video-play", { detail: video.current }))} onError={() => setFailed(true)}>
          Your browser cannot play this video.
        </video>
        {failed && <div role="alert" className="absolute inset-x-3 top-3 rounded-xl bg-black/85 p-3 text-center text-sm">This video couldn’t be played on this device. <a className="underline" href={selected.url} target="_blank" rel="noreferrer">Open video</a></div>}
      </> : imageLink ? <Link to={imageLink} className="block h-full w-full">{image}</Link> : image}
      {items.length > 1 && <>
        <span aria-live="polite" aria-atomic="true" className="pointer-events-none absolute right-3 top-3 rounded-full bg-black/65 px-3 py-1 text-xs font-medium tabular-nums text-white backdrop-blur-sm">{index + 1} / {items.length}</span>
        <button type="button" aria-label="Previous photo" disabled={index === 0} onClick={() => setIndex(index - 1)} className={`${arrowClass} left-2`}><ChevronLeft size={22} aria-hidden="true" /></button>
        <button type="button" aria-label="Next photo" disabled={index === items.length - 1} onClick={() => setIndex(index + 1)} className={`${arrowClass} right-2`}><ChevronRight size={22} aria-hidden="true" /></button>
        <div className="absolute inset-x-0 bottom-2 flex justify-center gap-1">{items.map((item, position) => <button key={`${item.fileId}-${position}`} type="button" aria-label={`View photo ${position + 1} of ${items.length}`} aria-pressed={position === index} onClick={() => setIndex(position)} className="flex h-8 w-7 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500"><span className={`h-1.5 rounded-full shadow ${position === index ? "w-4 bg-white" : "w-1.5 bg-white/50"}`} /></button>)}</div>
      </>}
    </div>
  );
};
export default PostMedia;
