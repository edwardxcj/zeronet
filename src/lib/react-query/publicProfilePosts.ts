import { useInfiniteQuery } from "@tanstack/react-query";
import { getPublicPosts } from "@/lib/appwrite/public";
import { QUERY_KEYS } from "./queryKeys";

export function usePublicProfilePosts(creatorId?: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: [QUERY_KEYS.GET_USER_POSTS, "publicPages", creatorId],
    meta: { public: true },
    queryFn: ({ pageParam }) => getPublicPosts({ creatorId, cursor: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: enabled && !!creatorId,
    staleTime: 30_000,
    retry: false,
  });
}
