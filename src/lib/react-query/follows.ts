import { useInfiniteQuery, useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { QUERY_KEYS } from "./queryKeys";
import { useUserContext } from "@/context/AuthContext";
import { getFollow, setFollow, listConnections, type ConnectionDirection, type FollowState } from "@/lib/appwrite/follows";

const pairKey = (viewerId: string, targetId?: string) =>
  ["follow", viewerId, targetId] as const;

const readKey = (viewerId: string, targetId: string | undefined, includeCounts: boolean) =>
  [...pairKey(viewerId, targetId), includeCounts] as const;

export function useGetFollow(targetId?: string, includeCounts = false, enabled = true) {
  const { user, isAuthenticated } = useUserContext();

  return useQuery({
    queryKey: readKey(user.id, targetId, includeCounts),
    meta: { public: !isAuthenticated },
    queryFn: () => {
      if (!targetId) throw new Error("Missing follow target.");
      return getFollow(targetId, includeCounts, !isAuthenticated);
    },
    enabled:
      enabled &&
      !!targetId &&
      (includeCounts || (isAuthenticated && !!user.id && user.id !== targetId)),
    staleTime: 30_000,
    refetchOnWindowFocus: includeCounts ? "always" : true,
    retry: false,
  });
}

export function useSetFollow(targetId: string) {
  const { user, isAuthenticated } = useUserContext();
  const queryClient = useQueryClient();
  const queryKey = pairKey(user.id, targetId);
  const mutationKey = ["setFollow", user.id, targetId];
  const pendingCount = useIsMutating({ mutationKey, exact: true });

  const mutation = useMutation({
    mutationKey,
    mutationFn: (following: boolean) => setFollow(targetId, following),
    onMutate: () => queryClient.cancelQueries({ queryKey }),
    onSuccess: async ({ following }) => {
      // A read started during the write can still contain the previous state.
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<FollowState>(readKey(user.id, targetId, false), { following });
      queryClient.setQueryData<FollowState>(
        readKey(user.id, targetId, true),
        (previous) => previous && { ...previous, following }
      );
      await queryClient.invalidateQueries({
        queryKey: [QUERY_KEYS.GET_FOLLOWING_CREATORS, user.id],
      });
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["connections"] }),
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({
          queryKey: readKey(user.id, user.id, true),
          exact: true,
        }),
      ]),
  });

  return {
    isPending: mutation.isPending || pendingCount > 0,
    setFollowing: (following: boolean, onError: () => void) => {
      if (
        !isAuthenticated ||
        !user.id ||
        !targetId ||
        user.id === targetId ||
        queryClient.isMutating({ mutationKey, exact: true })
      ) {
        return;
      }
      mutation.mutate(following, { onError });
    },
  };
}

export function useGetConnections(targetId: string, direction: ConnectionDirection) {
  const { user, isAuthenticated } = useUserContext();
  return useInfiniteQuery({
    queryKey: ["connections", user.id, targetId, direction],
    meta: { public: true },
    queryFn: ({ pageParam }) => listConnections(targetId, direction, pageParam, !isAuthenticated),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: !!targetId,
    retry: false,
  });
}
