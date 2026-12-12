import type { Connection, ConnectionCreateInput, ConnectionDetail, ConnectionList } from "@philotes/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";

export const connectionKeys = {
  all: ["connections"] as const,
  list: ["connections", "list"] as const,
  detail: (id: string) => ["connections", "detail", id] as const,
};

export function useConnections() {
  return useQuery({ queryKey: connectionKeys.list, queryFn: () => api.get<ConnectionList>("/connections") });
}

function useInvalidateConnections() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: connectionKeys.all });
}

export function useCreateConnection() {
  const invalidate = useInvalidateConnections();
  return useMutation({
    mutationFn: (input: ConnectionCreateInput) => api.post<Connection>("/connections", input),
    onSuccess: invalidate,
  });
}

/** start, stop and logout take no body (the server refuses an empty JSON body). */
export function useConnectionAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: "start" | "stop" | "logout" }) => api.post<ConnectionDetail>(`/connections/${id}/${action}`),
    onSuccess: (detail) => {
      queryClient.setQueryData(connectionKeys.detail(detail.id), detail);
      return queryClient.invalidateQueries({ queryKey: connectionKeys.list });
    },
  });
}

export function useDeleteConnection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/connections/${id}`),
    // Its conversations and messages went with it.
    onSuccess: () => queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === "connections" || q.queryKey[0] === "conversations" }),
  });
}

export function useRequestPairingCode() {
  return useMutation({
    mutationFn: ({ id, phone }: { id: string; phone: string }) => api.post<{ code: string }>(`/connections/${id}/pairing-code`, { phone }),
  });
}
