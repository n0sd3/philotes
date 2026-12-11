import type { DuplicatePair, ListResult, MergeInput, Person } from "@philotes/shared";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, toQuery } from "../../api/client";

export const mergeKeys = {
  all: ["merge"] as const,
  duplicates: ["merge", "duplicates"] as const,
};

export const DUPLICATES_PAGE_SIZE = 50;

/** Pages of suggested pairs, for "show more". */
export function useDuplicates() {
  return useInfiniteQuery({
    queryKey: mergeKeys.duplicates,
    queryFn: ({ pageParam }) =>
      api.get<ListResult<DuplicatePair>>(`/duplicates${toQuery({ limit: DUPLICATES_PAGE_SIZE, offset: pageParam })}`),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, page) => n + page.items.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
  });
}

/** Merges `otherId` into `winnerId`. A merge touches people, groups, relationships, dates, journal and today. */
export function useMergePeople() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ winnerId, input }: { winnerId: string; input: MergeInput }) =>
      api.post<Person>(`/people/${winnerId}/merge`, input),
    onSuccess: () => queryClient.invalidateQueries(),
  });
}
