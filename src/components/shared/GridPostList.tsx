import { Link } from "react-router-dom";

import PostStats from "./PostStats";
import { useUserContext } from "@/context/AuthContext";
import { relationshipDocuments } from "@/lib/appwrite/relationships";
import { getPostMedia } from "@/lib/postMedia";
import FeedImage from "./FeedImage";
import { Layers, Play } from "lucide-react";

type GridPostListProps = {
  posts?: unknown;
  showUser?: boolean;
  showStats?: boolean;
};

const GridPostList = ({
  posts,
  showUser = true,
  showStats = true,
}: GridPostListProps) => {
  const { user } = useUserContext();

  return (
    <ul className="grid-container">
      {relationshipDocuments(posts).map((post) => {
        const media = getPostMedia(post);
        const first = media[0];
        const isVideo = first?.type === "video";
        const duration = first?.duration;
        const coverUrl = (isVideo ? first.posterUrl : first?.url) || post.imageUrl;
        return (
        <li key={post.$id} className="relative min-w-0 h-80">
          <Link to={`/posts/${post.$id}`} className="grid-post_link">
            <FeedImage
              size={640}
              original={first?.type === "image" && first.mimeType === "image/gif"}
              src={coverUrl}
              alt="post"
              loading="lazy"
              className="h-full w-full object-cover"
            />
            {(isVideo || media.length > 1) && <span className="absolute right-3 top-3 flex items-center gap-1.5 rounded-full border border-white/10 bg-black/65 px-2.5 py-1.5 text-xs font-medium text-white backdrop-blur-sm" aria-label={isVideo ? "Video post" : `${media.length} photos`}>
              {isVideo ? <Play size={14} fill="currentColor" aria-hidden="true" /> : <Layers size={14} aria-hidden="true" />}
              {isVideo ? duration ? `${Math.floor(duration / 60)}:${String(Math.floor(duration % 60)).padStart(2, "0")}` : "Video" : media.length}
            </span>}
          </Link>

          <div className="grid-post_user">
            {showUser && (
              <div className="flex w-full min-w-0 items-center gap-2.5">
                <FeedImage
                  size={96}
                  src={
                    post.creator?.imageUrl ||
                    "/assets/icons/profile-placeholder.svg"
                  }
                  alt="creator"
                  loading="lazy"
                  className="h-8 w-8 shrink-0 rounded-full object-cover"
                />
                <p className="min-w-0 flex-1 break-words text-sm font-medium leading-snug [overflow-wrap:anywhere]">
                  {post.creator?.name || "Unknown creator"}
                </p>
              </div>
            )}
            {showStats && <PostStats post={post} userId={user.id} compact />}
          </div>
        </li>
        );
      })}
    </ul>
  );
};

export default GridPostList;
