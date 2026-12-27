import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useInView } from "react-intersection-observer";
import { Link } from "react-router-dom";

import {
  useGetFollowingPosts,
  useGetHomeCreators,
} from "@/lib/react-query/queriesAndMutations";
import { reportPreview, watchFirstPhoto } from "@/lib/portfolio";
import { useHomeFeed } from "@/lib/react-query/homeFeed";
import {
  captureHomeScroll,
  readHomeView,
  rememberHomeFeed,
  rememberHomeScroll,
  restoreHomeScroll,
  uniqueFeedPosts,
  type HomeFeed,
} from "@/lib/homeFeedState";
import Loader from "@/components/shared/Loader";
import PostCard from "@/components/shared/PostCard";
import UserCard from "@/components/shared/UserCard";
import { Button } from "@/components/ui/button";
import { useUserContext } from "@/context/AuthContext";
import { useAuthGate } from "@/context/AuthGateContext";

const feeds = [
  { id: "all", label: "All posts" },
  { id: "following", label: "Following" },
] as const;

function FeedError({
  message,
  isFetching,
  onRetry,
}: {
  message: string;
  isFetching: boolean;
  onRetry: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <p role="status" className="text-light-3">{message}</p>
      <Button
        type="button"
        className="shad-button_dark_4"
        disabled={isFetching}
        onClick={onRetry}
      >
        Try again
      </Button>
    </div>
  );
}

function HomeCreators() {
  const { data: creators, isLoading, isFetching, refetch } = useGetHomeCreators();
  return (
    <div className="home-creators">
      <h3 className="h3-bold text-light-1">Top Creators</h3>
      {isLoading && !creators ? <Loader /> : !creators ? (
        <FeedError message="Could not load creators." isFetching={isFetching} onRetry={() => void refetch()} />
      ) : (
        <ul className="grid 2xl:grid-cols-2 gap-6">
          {creators.documents.map((creator) => <li key={creator.$id}><UserCard user={creator} /></li>)}
        </ul>
      )}
    </div>
  );
}

function useDesktopCreators() {
  const [visible, setVisible] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 1280px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1280px)");
    const update = () => setVisible(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return visible;
}

const HomeContent = ({ viewerId }: { viewerId: string }) => {
  const [feed, setFeed] = useState<HomeFeed>(() => readHomeView(viewerId).feed);
  const [ready, setReady] = useState(false);
  const feedContainer = useRef<HTMLDivElement>(null);
  const restoredFeed = useRef<HomeFeed>();
  const pageCount = useRef(0);
  const desiredPosition = useMemo(() => readHomeView(viewerId).positions[feed], [viewerId, feed]);
  const { ref: nextPageRef, inView } = useInView({
    rootMargin: "120px",
    fallbackInView: false,
  });
  const { isAuthenticated, isLoading: isAuthLoading } = useUserContext();
  const { requestAuth } = useAuthGate();
  const isFollowingFeed = isAuthenticated && feed === "following";
  const previousViewer = useRef(viewerId);
  const showCreators = useDesktopCreators();

  const recentPosts = useHomeFeed(!isFollowingFeed);
  const followingPosts = useGetFollowingPosts(isFollowingFeed);
  const retainedFollowing = useRef(followingPosts.data);
  if (followingPosts.data) retainedFollowing.current = followingPosts.data;
  const activeFeed = isFollowingFeed ? followingPosts : recentPosts;
  // The existing Following hook hides data while refreshing creator IDs. Keep
  // its last loaded cards mounted so that a background refresh cannot clamp scroll.
  const data = isFollowingFeed ? followingPosts.data ?? retainedFollowing.current : recentPosts.data;
  const posts = useMemo(() => data ? uniqueFeedPosts(data.pages) : undefined, [data]);
  const loadedPages = data?.pages.length ?? 0;
  pageCount.current = loadedPages;
  const {
    fetchNextPage,
    fetchStatus,
    hasNextPage,
    isFetchingNextPage,
    isError,
    isFetching,
  } = activeFeed;

  useLayoutEffect(() => {
    const previous = previousViewer.current;
    if (previous === viewerId) return;
    previousViewer.current = viewerId;
    retainedFollowing.current = undefined;
    if (previous === "guest" && viewerId !== "guest" && feedContainer.current) {
      rememberHomeFeed(viewerId, "all");
      rememberHomeScroll(viewerId, "all", captureHomeScroll(feedContainer.current, pageCount.current));
    } else {
      rememberHomeFeed(viewerId, "all");
      restoredFeed.current = undefined;
      setFeed("all");
      setReady(false);
    }
  }, [viewerId]);

  useLayoutEffect(() => {
    const container = feedContainer.current;
    if (!container) return;
    const save = () => {
      if (restoredFeed.current === feed) {
        rememberHomeScroll(viewerId, feed, captureHomeScroll(container, pageCount.current));
      }
    };
    const stopRestoring = () => {
      if (restoredFeed.current === feed || pageCount.current === 0) return;
      restoredFeed.current = feed;
      setReady(true);
      save();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) stopRestoring();
    };
    container.addEventListener("scroll", save, { passive: true });
    container.addEventListener("wheel", stopRestoring, { passive: true });
    container.addEventListener("touchstart", stopRestoring, { passive: true });
    container.addEventListener("keydown", onKeyDown);
    return () => {
      // Capture this actual element before React removes it on navigation.
      save();
      container.removeEventListener("scroll", save);
      container.removeEventListener("wheel", stopRestoring);
      container.removeEventListener("touchstart", stopRestoring);
      container.removeEventListener("keydown", onKeyDown);
    };
  }, [viewerId, feed]);

  useLayoutEffect(() => {
    if (restoredFeed.current === feed || !posts || !feedContainer.current) return;
    // The cache normally supplies these pages immediately. If it expired while
    // visiting a post, recover only the number of pages the viewer had loaded.
    if (loadedPages < desiredPosition.pages && hasNextPage && !isError) {
      if (fetchStatus === "idle" && !isFetching) void fetchNextPage({ cancelRefetch: false });
      return;
    }
    restoreHomeScroll(feedContainer.current, desiredPosition);
    restoredFeed.current = feed;
    setReady(true);
  }, [feed, posts, loadedPages, desiredPosition, hasNextPage, isError, isFetching, fetchStatus, fetchNextPage]);

  useEffect(() => {
    if (
      ready &&
      inView &&
      hasNextPage &&
      fetchStatus === "idle" &&
      !isFetching &&
      !isError
    ) {
      void fetchNextPage({ cancelRefetch: false });
    }
  }, [fetchNextPage, fetchStatus, hasNextPage, inView, isError, isFetching, ready]);

  useEffect(() => {
    if (!reportPreview) return;
    if (!posts?.length) {
      if (isError || posts) reportPreview("error");
      return;
    }
    const first = feedContainer.current?.querySelector("[data-home-post] .post-card_img");
    const image = first?.querySelector("img");
    if (image) return watchFirstPhoto(image, reportPreview);

    const video = first?.querySelector("video");
    if (!video?.poster) {
      reportPreview("error");
      return;
    }
    const poster = new Image();
    poster.crossOrigin = video.crossOrigin;
    poster.src = video.poster;
    return watchFirstPhoto(poster, reportPreview);
  }, [posts, isError]);

  const selectFeed = (nextFeed: HomeFeed) => {
    if (nextFeed === "following" && !requestAuth({ intent: "Sign in to see posts from people you follow." })) return;
    if (nextFeed === feed) return;
    if (feedContainer.current && restoredFeed.current === feed) {
      rememberHomeScroll(viewerId, feed, captureHomeScroll(feedContainer.current, loadedPages));
    }
    rememberHomeFeed(viewerId, nextFeed);
    restoredFeed.current = undefined;
    setReady(false);
    setFeed(nextFeed);
  };

  return (
    <div className="flex flex-1">
      <div ref={feedContainer} className="home-container scroll-auto">
        <div className="home-posts">
          <div className="flex w-full flex-col gap-4">
            <h2 className="h3-bold md:h2-bold">Home</h2>
            <div
              role="group"
              aria-label="Choose a feed"
              className="inline-flex w-fit gap-1 rounded-xl border border-dark-4 bg-dark-2 p-1"
            >
              {feeds.map(({ id, label }) => (
                <Button
                  key={id}
                  type="button"
                  variant="ghost"
                  aria-pressed={(isFollowingFeed ? "following" : "all") === id}
                  aria-controls="home-feed"
                  className={`rounded-lg px-5 ${
                    (isFollowingFeed ? "following" : "all") === id
                      ? "bg-primary-500 text-white hover:bg-primary-500"
                      : "text-light-3 hover:bg-dark-4 hover:text-white"
                  }`}
                  onClick={() => selectFeed(id)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>

          <section
            id="home-feed"
            aria-label={isFollowingFeed ? "Following" : "All posts"}
            className="flex w-full flex-col items-center gap-6"
          >
            {(activeFeed.isLoading && !posts) || (isFollowingFeed && isAuthLoading) ? (
              <Loader />
            ) : isFollowingFeed && !isAuthenticated ? (
              <div className="flex flex-col items-center gap-3 text-center">
                <p className="text-light-3">Sign in to see posts from people you follow.</p>
                <Link to="/sign-in" className="text-primary-500 hover:underline">Sign in</Link>
              </div>
            ) : !posts || (activeFeed.isError && posts.length === 0) ? (
              <FeedError
                message={isFollowingFeed ? "Could not load your Following feed." : "Could not load posts."}
                isFetching={activeFeed.isFetching}
                onRetry={() => void activeFeed.refetch()}
              />
            ) : posts.length === 0 && !hasNextPage ? (
              <div className="flex flex-col items-center gap-3 py-6 text-center">
                <p className="text-light-3">
                  {isFollowingFeed ? "No posts from people you follow yet." : "No posts yet."}
                </p>
                {isFollowingFeed && (
                  <Link to="/all-users" className="text-primary-500 hover:underline">Find people to follow</Link>
                )}
              </div>
            ) : (
              <>
                {!ready && desiredPosition.top > 0 && (
                  <p role="status" className="sr-only">Restoring your place…</p>
                )}
                {posts.length > 0 && (
                  <ul className="flex w-full flex-col gap-9">
                    {posts.map((post) => (
                      <li key={post.$id} data-home-post={post.$id} className="flex justify-center w-full">
                        <PostCard post={post} />
                      </li>
                    ))}
                  </ul>
                )}
                {activeFeed.isError ? (
                  <FeedError
                    message="Could not update posts."
                    isFetching={activeFeed.isFetching}
                    onRetry={() => void activeFeed.refetch()}
                  />
                ) : hasNextPage && (
                  <div ref={nextPageRef} className="flex w-full justify-center">
                    <Button
                      type="button"
                      variant="ghost"
                      className="text-light-3 hover:bg-dark-4"
                      disabled={fetchStatus !== "idle" || isFetching || !ready}
                      onClick={() => void fetchNextPage({ cancelRefetch: false })}
                    >
                      {isFetchingNextPage ? "Loading…" : "Load more"}
                    </Button>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      </div>

      {showCreators && <HomeCreators />}
    </div>
  );
};

const Home = () => {
  const { user } = useUserContext();
  return <HomeContent viewerId={user.id || "guest"} />;
};

export default Home;
