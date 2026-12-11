import type { Today } from "@philotes/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";
import { useMarkPersonContacted } from "../people/api";

// Mutations of dates, journal and people invalidate this prefix themselves.
export const todayKeys = { all: ["today"] as const };

export function useToday() {
  return useQuery({ queryKey: todayKeys.all, queryFn: () => api.get<Today>("/today") });
}

/** "Contacted today" for one person; refreshes the home screen as well as the people keys. */
export function useContactedToday() {
  const queryClient = useQueryClient();
  const mark = useMarkPersonContacted();
  return {
    isPending: mark.isPending,
    error: mark.error,
    mark: (personId: string) =>
      mark.mutate(personId, { onSuccess: () => void queryClient.invalidateQueries({ queryKey: todayKeys.all }) }),
  };
}
