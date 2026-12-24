import { AppwriteException } from "appwrite";
import { useInfiniteQuery } from "@tanstack/react-query";

import { QUERY_KEYS } from "./queryKeys";
import { portfolioPreview } from "@/lib/portfolio";
import { getPublicPosts } from "@/lib/appwrite/public";

export function useHomeFeed(enabled: boolean) {
  return useInfiniteQuery({
    // Keep the existing mutation invalidations, without sharing useQuery's shape.
    queryKey: [QUERY_KEYS.GET_RECENT_POSTS, "homePages", "public"],
    meta: { public: true },
    queryFn: ({ pageParam }) => getPublicPosts({ cursor: pageParam ?? undefined, order: "created" }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled,
    staleTime: 30_000,
    refetchInterval: portfolioPreview ? 60_000 : false,
    gcTime: 60 * 60_000,
    retry: (failureCount, error) => {
      if (error instanceof AppwriteException && [400, 401, 403, 404].includes(error.code)) return false;
      return failureCount < 2;
    },
  });
}
