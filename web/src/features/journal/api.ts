import type {
  CreateJournalEntryInput,
  JournalEntry,
  JournalListParams,
  ListResult,
  UpdateJournalEntryInput,
} from "@philotes/shared";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, toQuery } from "../../api/client";

export const PAGE_SIZE = 20;

export type JournalFilters = Omit<JournalListParams, "limit" | "offset">;

export const journalKeys = {
  all: ["journal"] as const,
  list: (params: Pick<JournalListParams, "personId" | "limit" | "offset">) => ["journal", "list", params] as const,
  timeline: (filters: JournalFilters) => ["journal", "timeline", filters] as const,
};

function fetchPage(filters: JournalFilters, offset: number, limit = PAGE_SIZE) {
  const { personId, kind, from, to, q } = filters;
  return api.get<ListResult<JournalEntry>>(`/journal${toQuery({ personId, kind, from, to, q, limit, offset })}`);
}

/** The timeline with "load more": pages of PAGE_SIZE entries. */
export function useJournalTimeline(filters: JournalFilters) {
  return useInfiniteQuery({
    queryKey: journalKeys.timeline(filters),
    queryFn: ({ pageParam }) => fetchPage(filters, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.items.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
  });
}

/** The latest entries linked to a person. */
export function usePersonJournal(personId: string, limit: number) {
  return useQuery({
    queryKey: journalKeys.list({ personId, limit, offset: 0 }),
    queryFn: () => fetchPage({ personId }, 0, limit),
  });
}

// An entry changes people.last_contact_at and shows on the today page, so those caches go stale too.
function useInvalidateJournal() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      [journalKeys.all, ["people"], ["today"]].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
}

export function useCreateJournalEntry() {
  const invalidate = useInvalidateJournal();
  return useMutation({
    mutationFn: (input: CreateJournalEntryInput) => api.post<JournalEntry>("/journal", input),
    onSuccess: invalidate,
  });
}

export function useUpdateJournalEntry() {
  const invalidate = useInvalidateJournal();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateJournalEntryInput }) =>
      api.patch<JournalEntry>(`/journal/${id}`, input),
    onSuccess: invalidate,
  });
}

export function useDeleteJournalEntry() {
  const invalidate = useInvalidateJournal();
  return useMutation({ mutationFn: (id: string) => api.delete(`/journal/${id}`), onSuccess: invalidate });
}
