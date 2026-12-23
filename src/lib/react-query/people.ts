import { useMemo } from "react";
import { AppwriteException } from "appwrite";
import { useInfiniteQuery } from "@tanstack/react-query";

import { useUserContext } from "@/context/AuthContext";
import { getPeoplePage } from "@/lib/appwrite/people";
import { getPublicPeople } from "@/lib/appwrite/public";

export function usePeople() {
  const { user, isAuthenticated } = useUserContext();
  const query = useInfiniteQuery({
    queryKey: ["people", user.id],
    meta: { public: !isAuthenticated },
    queryFn: async ({ pageParam }) => {
      const page = isAuthenticated ? await getPeoplePage(pageParam) : await getPublicPeople(pageParam ?? undefined);
      return { documents: page.documents, nextCursor: page.nextCursor ?? undefined };
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    staleTime: 30_000,
    retry: (failureCount, error) => {
      if (error instanceof AppwriteException && error.code >= 400 && error.code < 500) {
        return false;
      }
      return failureCount < 2;
    },
  });

  const people = useMemo(() => {
    const seen = new Set<string>();
    return (query.data?.pages.flatMap((page) => page.documents) ?? []).filter((person) => {
      if (seen.has(person.$id)) return false;
      seen.add(person.$id);
      return true;
    });
  }, [query.data]);

  return { ...query, people };
}
