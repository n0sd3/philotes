import type {
  ListResult,
  PeopleSort,
  Person,
  PersonCreateInput,
  PersonSummary,
  PersonUpdateInput,
} from "@philotes/shared";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, toQuery } from "../../api/client";

/** Filters of the people list, in the order they appear in the URL. */
export type PeopleFilters = { q?: string; groupId?: string; favorite?: boolean; sort: PeopleSort };

export const peopleKeys = {
  all: ["people"] as const,
  list: (filters: PeopleFilters) => ["people", "list", filters] as const,
  search: (q: string) => ["people", "search", q] as const,
  detail: (id: string) => ["people", "detail", id] as const,
};

export const PEOPLE_PAGE_SIZE = 50;
const PICKER_SIZE = 20;

/** Pages of the people list, for "load more". */
export function usePeopleList(filters: PeopleFilters) {
  return useInfiniteQuery({
    queryKey: peopleKeys.list(filters),
    queryFn: ({ pageParam }) =>
      api.get<ListResult<PersonSummary>>(`/people${toQuery({ ...filters, limit: PEOPLE_PAGE_SIZE, offset: pageParam })}`),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, page) => n + page.items.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
  });
}

/** First matches for a search box (PersonPicker). */
export function usePeopleSearch(q: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: peopleKeys.search(q),
    queryFn: () => api.get<ListResult<PersonSummary>>(`/people${toQuery({ q: q || undefined, limit: PICKER_SIZE })}`),
  });
}

export function usePerson(id: string) {
  return useQuery({ queryKey: peopleKeys.detail(id), queryFn: () => api.get<Person>(`/people/${id}`), enabled: id !== "" });
}

// A person's name, trash state and last contact show in every feature (today, groups, dates, journal, search...).
function useInvalidatePeople() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries();
}

export function useCreatePerson() {
  const invalidate = useInvalidatePeople();
  return useMutation({
    mutationFn: (input: PersonCreateInput) => api.post<Person>("/people", input),
    onSuccess: invalidate,
  });
}

export function useUpdatePerson() {
  const invalidate = useInvalidatePeople();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: PersonUpdateInput }) => api.patch<Person>(`/people/${id}`, input),
    onSuccess: invalidate,
  });
}

export function useDeletePerson() {
  const invalidate = useInvalidatePeople();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/people/${id}`),
    // Not awaited: the page navigates away at once instead of refetching the deleted person first.
    onSuccess: () => void invalidate(),
  });
}

/** Records a contact now. */
export function useMarkPersonContacted() {
  const invalidate = useInvalidatePeople();
  return useMutation({
    mutationFn: (id: string) => api.post<Person>(`/people/${id}/contacted`),
    onSuccess: invalidate,
  });
}
