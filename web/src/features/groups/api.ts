// Reference feature: server state through TanStack Query. Keys start with the feature name;
// every mutation invalidates the feature's keys (and those of features showing the same data).
import type { CreateGroupInput, Group, ListParams, ListResult, UpdateGroupInput } from "@philotes/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, toQuery } from "../../api/client";

export const groupKeys = {
  all: ["groups"] as const,
  list: (params: ListParams) => ["groups", "list", params] as const,
};

// shortcut: one page of up to 200 groups, no pager; add paging if someone keeps more groups than that.
const ALL: ListParams = { limit: 200, offset: 0 };

export function useGroups(params: ListParams = ALL) {
  return useQuery({
    queryKey: groupKeys.list(params),
    queryFn: () => api.get<ListResult<Group>>(`/groups${toQuery(params)}`),
  });
}

function useInvalidateGroups() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: groupKeys.all });
}

export function useCreateGroup() {
  const invalidate = useInvalidateGroups();
  return useMutation({ mutationFn: (input: CreateGroupInput) => api.post<Group>("/groups", input), onSuccess: invalidate });
}

export function useUpdateGroup() {
  const invalidate = useInvalidateGroups();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateGroupInput }) => api.patch<Group>(`/groups/${id}`, input),
    onSuccess: invalidate,
  });
}

export function useDeleteGroup() {
  const invalidate = useInvalidateGroups();
  return useMutation({ mutationFn: (id: string) => api.delete(`/groups/${id}`), onSuccess: invalidate });
}
