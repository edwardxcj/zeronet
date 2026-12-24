import {
  useQuery,
  useMutation,
  useQueryClient,
  useInfiniteQuery,
  type QueryClient,
} from "@tanstack/react-query";
import { AppwriteException, type Models } from "appwrite";

import { QUERY_KEYS } from "@/lib/react-query/queryKeys";
import {
  createUserAccount,
  signInAccount,
  getCurrentUser,
  signOutAccount,
  getUsers,
  createPost,
  getPostById,
  updatePost,
  getUserPosts,
  deletePost,
  likePost,
  getUserById,
  updateUser,
  getRecentPosts,
  getInfinitePosts,
  getFollowingCreatorIds,
  getFollowingPosts,
  searchPosts,
  savePost,
  deleteSavedPost,
} from "@/lib/appwrite/api";
import { listFollowingAccounts } from "@/lib/appwrite/follows";
import { useUserContext } from "@/context/AuthContext";
import { INewPost, INewUser, IUpdatePost, IUpdateUser } from "@/types";
import { relationshipDocuments, relationshipId } from "@/lib/appwrite/relationships";
import { getPublicPeople, getPublicPost, getPublicPosts, getPublicProfile } from "@/lib/appwrite/public";
import { markPublicHomeDirty } from "@/lib/publicHome";

const currentUserKey = (viewerId: string) => [QUERY_KEYS.GET_CURRENT_USER, viewerId];

function retryDocumentRequest(failureCount: number, error: Error) {
  if (error instanceof AppwriteException && [400, 401, 403, 404].includes(error.code)) {
    return false;
  }
  return failureCount < 2;
}

function invalidatePostLists(queryClient: QueryClient) {
  // Writes must bypass the shared first-page snapshot before any observer starts
  // its invalidated read, including a request started by the HTML bootstrap.
  markPublicHomeDirty();
  return Promise.all([
    QUERY_KEYS.GET_RECENT_POSTS,
    QUERY_KEYS.GET_FOLLOWING_POSTS,
    QUERY_KEYS.GET_INFINITE_POSTS,
    QUERY_KEYS.GET_USER_POSTS,
    QUERY_KEYS.SEARCH_POSTS,
    QUERY_KEYS.GET_USER_BY_ID,
    QUERY_KEYS.GET_CURRENT_USER,
  ].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
}

// ============================================================
// AUTH QUERIES
// ============================================================

export const useCreateUserAccount = () => {
  return useMutation({
    mutationFn: (user: INewUser) => createUserAccount(user),
  });
};

export const useSignInAccount = () => {
  return useMutation({
    mutationFn: (user: { email: string; password: string }) =>
      signInAccount(user),
  });
};

export const useSignOutAccount = () => {
  return useMutation({
    mutationFn: signOutAccount,
  });
};

// ============================================================
// POST QUERIES
// ============================================================

export const useGetPosts = () => {
  const { user, isAuthenticated } = useUserContext();
  return useInfiniteQuery({
    queryKey: [QUERY_KEYS.GET_INFINITE_POSTS, user.id],
    meta: { public: !isAuthenticated },
    queryFn: ({ pageParam }) => isAuthenticated ? getInfinitePosts({ pageParam }) : getPublicPosts({ cursor: pageParam ?? undefined, order: "updated" }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage, pages) => {
      const loaded = pages.reduce((count, page) => count + page.documents.length, 0);
      if (loaded >= lastPage.total) return undefined;
      return lastPage.documents[lastPage.documents.length - 1]?.$id;
    },
    retry: retryDocumentRequest,
  });
};

export function useGetFollowingPosts(enabled: boolean) {
  const { user, isAuthenticated } = useUserContext();
  const active = enabled && isAuthenticated && !!user.id;

  const creators = useQuery({
    queryKey: [QUERY_KEYS.GET_FOLLOWING_CREATORS, user.id],
    queryFn: async () => getFollowingCreatorIds(await listFollowingAccounts()),
    enabled: active,
    retry: retryDocumentRequest,
  });

  const posts = useInfiniteQuery({
    queryKey: [QUERY_KEYS.GET_FOLLOWING_POSTS, user.id, creators.data],
    queryFn: ({ pageParam }) => getFollowingPosts(creators.data ?? [], pageParam),
    initialPageParam: null as Parameters<typeof getFollowingPosts>[1],
    getNextPageParam: (lastPage) => lastPage.nextCursors,
    enabled: active && creators.isSuccess && !creators.isFetching,
    retry: retryDocumentRequest,
  });

  return {
    ...posts,
    data: creators.isFetching || creators.isError ? undefined : posts.data,
    isLoading: active && (creators.isPending || creators.isFetching || posts.isLoading),
    isError: creators.isError || posts.isError,
    isFetching: creators.isFetching || posts.isFetching,
    refetch: () => (creators.isError ? creators.refetch() : posts.refetch()),
  };
}

export const useSearchPosts = (searchTerm: string) => {
  const { user, isAuthenticated } = useUserContext();
  return useQuery({
    queryKey: [QUERY_KEYS.SEARCH_POSTS, searchTerm, user.id],
    meta: { public: !isAuthenticated },
    queryFn: () => isAuthenticated ? searchPosts(searchTerm) : getPublicPosts({ search: searchTerm }),
    enabled: !!searchTerm,
    retry: retryDocumentRequest,
  });
};

export const useGetRecentPosts = () => {
  const { user, isAuthenticated } = useUserContext();
  return useQuery({
    queryKey: [QUERY_KEYS.GET_RECENT_POSTS, user.id],
    meta: { public: !isAuthenticated },
    queryFn: () => isAuthenticated ? getRecentPosts() : getPublicPosts(),
  });
};

export const useCreatePost = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (post: INewPost) => createPost(post),
    retry: false,
    onSuccess: (post) => {
      if (post) void invalidatePostLists(queryClient);
    },
  });
};

export const useGetPostById = (postId?: string) => {
  const { user, isAuthenticated } = useUserContext();
  return useQuery({
    queryKey: [QUERY_KEYS.GET_POST_BY_ID, postId, user.id],
    meta: { public: !isAuthenticated },
    queryFn: () => isAuthenticated ? getPostById(postId) : getPublicPost(postId!),
    enabled: !!postId,
    retry: retryDocumentRequest,
  });
};

export const useGetUserPosts = (userId?: string) => {
  const { user, isAuthenticated } = useUserContext();
  return useQuery({
    queryKey: [QUERY_KEYS.GET_USER_POSTS, userId, user.id],
    meta: { public: !isAuthenticated },
    queryFn: () => isAuthenticated ? getUserPosts(userId) : getPublicPosts({ creatorId: userId }),
    enabled: !!userId,
    retry: retryDocumentRequest,
  });
};

export const useUpdatePost = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (post: IUpdatePost) => updatePost(post),
    retry: false,
    onSuccess: (data) => {
      if (!data) return;
      void invalidatePostLists(queryClient);
      void queryClient.invalidateQueries({ queryKey: [QUERY_KEYS.GET_POST_BY_ID, data.$id] });
    },
  });
};

export const useDeletePost = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ postId, imageId }: { postId: string; imageId?: string }) =>
      deletePost(postId, imageId),
    onSuccess: (_, { postId }) => {
      void invalidatePostLists(queryClient);
      void queryClient.invalidateQueries({
        queryKey: [QUERY_KEYS.GET_POST_BY_ID, postId],
        refetchType: "none",
      });
    },
  });
};

export const useLikePost = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ["likePost"],
    mutationFn: ({
      postId,
      userId,
      shouldLike,
    }: {
      postId: string;
      userId: string;
      shouldLike: boolean;
    }) => likePost(postId, userId, shouldLike),
    onSuccess: (data, { userId }) => {
      void invalidatePostLists(queryClient);
      queryClient.setQueryData(["postLikes", userId, data.$id], {
        postId: data.$id,
        likes: data.likes,
      });
      void queryClient.invalidateQueries({ queryKey: [QUERY_KEYS.GET_POST_BY_ID, data.$id] });
      void queryClient.invalidateQueries({ queryKey: ["postLikes", userId, data.$id] });
    },
  });
};

export const useSavePost = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, post }: { userId: string; post: Models.Document }) =>
      savePost(userId, post.$id),
    onSuccess: async (record, { post, userId }) => {
      await queryClient.cancelQueries({ queryKey: currentUserKey(userId) });
      queryClient.setQueryData<Models.Document | null>(currentUserKey(userId), (profile) => {
        if (!profile || profile.$id !== userId) return profile;
        const otherRecords = relationshipDocuments(profile.save).filter(
          (saved) => relationshipId(saved.post) !== post.$id
        );
        return { ...profile, save: [...otherRecords, { ...record, post }] };
      });
    },
  });
};

export const useDeleteSavedPost = () => {
  const queryClient = useQueryClient();
  const { user } = useUserContext();
  return useMutation({
    mutationFn: (savedRecordId: string) => deleteSavedPost(savedRecordId),
    onSuccess: async (_, savedRecordId) => {
      await queryClient.cancelQueries({ queryKey: currentUserKey(user.id) });
      queryClient.setQueryData<Models.Document | null>(currentUserKey(user.id), (profile) => {
        if (!profile) return profile;
        return {
          ...profile,
          save: relationshipDocuments(profile.save).filter((record) => record.$id !== savedRecordId),
        };
      });
    },
  });
};

// ============================================================
// USER QUERIES
// ============================================================

export const useGetCurrentUser = () => {
  const { user, isAuthenticated } = useUserContext();
  return useQuery({
    queryKey: currentUserKey(user.id),
    queryFn: getCurrentUser,
    enabled: isAuthenticated && !!user.id,
    staleTime: 15_000,
  });
};

export const useGetUsers = (limit?: number, enabled = true) => {
  const { user, isAuthenticated } = useUserContext();
  return useQuery({
    queryKey: [QUERY_KEYS.GET_USERS, limit, user.id],
    meta: { public: !isAuthenticated },
    queryFn: () => isAuthenticated ? getUsers(limit) : getPublicPeople(undefined, limit),
    enabled,
    staleTime: 30_000,
  });
};

// The homepage's public creator cards are identical for guests and members.
// A stable key also reuses the anonymous HTML bootstrap after sign-in.
export const useGetHomeCreators = () => useQuery({
  queryKey: [QUERY_KEYS.GET_USERS, "homeCreators", "public", 10],
  meta: { public: true },
  queryFn: () => getPublicPeople(undefined, 10),
  staleTime: 30_000,
  retry: retryDocumentRequest,
});

// Profile headers and their embedded public posts are the same for every
// visitor. Keep them across sign-in instead of refetching expanded private data.
export const useGetProfileHeader = (userId: string) => useQuery({
  queryKey: [QUERY_KEYS.GET_USER_BY_ID, userId, "publicHeader", "public"],
  meta: { public: true },
  queryFn: () => getPublicProfile(userId),
  enabled: !!userId,
  staleTime: 30_000,
  retry: retryDocumentRequest,
});

export const useGetUserById = (userId: string) => {
  const { user, isAuthenticated } = useUserContext();
  return useQuery({
    queryKey: [QUERY_KEYS.GET_USER_BY_ID, userId, user.id],
    meta: { public: !isAuthenticated },
    queryFn: () => isAuthenticated ? getUserById(userId) : getPublicProfile(userId),
    enabled: !!userId,
    staleTime: 30_000,
    retry: retryDocumentRequest,
  });
};

export const useUpdateUser = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (user: IUpdateUser) => updateUser(user),
    onSuccess: (data) => {
      if (!data) return;
      void invalidatePostLists(queryClient);
      void queryClient.invalidateQueries({
        queryKey: [QUERY_KEYS.GET_USERS],
      });
    },
  });
};
