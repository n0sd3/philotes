import { SEARCH_MIN_LENGTH, type SearchResults } from "@philotes/shared";
import { useQuery } from "@tanstack/react-query";
import { api, toQuery } from "../../api/client";

export const searchKeys = {
  all: ["search"] as const,
  results: (q: string, limit: number) => ["search", "results", q, limit] as const,
};

/** True when the text is long enough to be sent to the server (the server answers empty lists otherwise). */
export const isSearchable = (q: string): boolean => q.trim().length >= SEARCH_MIN_LENGTH;

export function useSearch(q: string, limit: number) {
  const text = q.trim();
  return useQuery({
    queryKey: searchKeys.results(text, limit),
    queryFn: () => api.get<SearchResults>(`/search${toQuery({ q: text, limit })}`),
    enabled: isSearchable(text),
  });
}
