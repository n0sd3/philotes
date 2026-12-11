import { type ListResult, type TrashItem, type TrashKind } from "@philotes/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";

export const trashKeys = { all: ["trash"] as const };

// shortcut: the server returns the whole trash in one answer (30 days of deletions); add paging if it ever grows large.
export function useTrash() {
  return useQuery({ queryKey: trashKeys.all, queryFn: () => api.get<ListResult<TrashItem>>("/trash") });
}

const path = (kind: TrashKind, id: string) => `/trash/${kind === "person" ? "people" : "journal"}/${id}`;

/** Restoring brings data back into other features' lists; purging also unlinks reminders and removes notifications. */
function useInvalidate(prefixes: readonly string[]) {
  const queryClient = useQueryClient();
  return () => Promise.all(prefixes.map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
}

export function useRestoreTrashItem() {
  const invalidate = useInvalidate(["trash", "people", "journal", "groups", "today", "dates", "relationships"]);
  return useMutation({
    mutationFn: ({ kind, id }: Pick<TrashItem, "kind" | "id">) => api.post(`${path(kind, id)}/restore`),
    onSuccess: invalidate,
  });
}

export function usePurgeTrashItem() {
  const invalidate = useInvalidate(["trash", "dates"]);
  return useMutation({
    mutationFn: ({ kind, id }: Pick<TrashItem, "kind" | "id">) => api.delete(path(kind, id)),
    onSuccess: invalidate,
  });
}

export function useEmptyTrash() {
  const invalidate = useInvalidate(["trash", "dates"]);
  return useMutation({ mutationFn: () => api.delete("/trash"), onSuccess: invalidate });
}
