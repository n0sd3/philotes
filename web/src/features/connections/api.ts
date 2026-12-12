import type { Connection, ConnectionCreateInput, ConnectionDetail, ConnectionList, ConnectionLogin, ConnectionLoginStepInput, NetworkUserList } from "@philotes/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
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

// ---- Login to a network through its bridge (v0.3). The query lives under ["connections"], so the connection event refetches it. ----

export const loginKey = (id: string) => ["connections", "login", id] as const;

/** `refetchInterval` covers an event stream that is down while the dialog waits for a QR or an approval. */
export function useConnectionLogin(id: string, pollMs: number) {
  return useQuery({
    queryKey: loginKey(id),
    queryFn: () => api.get<ConnectionLogin>(`/connections/${id}/login`),
    refetchInterval: (query) => (query.state.data?.step?.type === "done" ? false : pollMs),
    // The step may hold a QR: nothing of it outlives the dialog.
    gcTime: 0,
  });
}

/**
 * A mutation whose variables and answer never stay in the mutation cache: what was typed or pasted (passwords,
 * codes, cookies) and a QR must not outlive the request. The caller copies the answer into the login query in
 * `onSuccess`; only the error (it holds no variables) is kept, for display. `networkMode: "always"` makes an
 * offline request fail at once instead of pausing and sending a stale code when the network returns.
 */
export function useTransientMutation<V, R>(mutationFn: (variables: V) => Promise<R>, onSuccess: (answer: R) => void, onSettled: () => void, onFailure?: (error: Error) => void) {
  const [error, setError] = useState<Error | null>(null);
  const m = useMutation({
    mutationFn,
    networkMode: "always",
    gcTime: 0,
    onSuccess,
    onError: (e) => {
      setError(e);
      onFailure?.(e);
    },
    onSettled,
  });
  const { reset, status } = m;
  // Settled: drop the observed mutation (and with it the variables) now, not when the dialog unmounts.
  useEffect(() => {
    if (status === "success" || status === "error") reset();
  }, [status, reset]);
  return {
    mutate: (variables: V) => {
      setError(null);
      m.mutate(variables);
    },
    isPending: m.isPending,
    error,
    reset: () => setError(null),
  };
}

export function useStartLogin(id: string) {
  const queryClient = useQueryClient();
  return useTransientMutation(
    (flowId: string) => api.post<ConnectionLogin>(`/connections/${id}/login`, { flowId }),
    (login) => queryClient.setQueryData(loginKey(id), login),
    () => undefined,
  );
}

/** Sends the values of a step (typed fields or cookies). A failure keeps the step: the owner retries it. */
export function useSubmitLoginStep(id: string) {
  const queryClient = useQueryClient();
  return useTransientMutation(
    (input: ConnectionLoginStepInput) => api.post<ConnectionLogin>(`/connections/${id}/login/step`, input),
    (login) => queryClient.setQueryData(loginKey(id), login),
    () => void queryClient.invalidateQueries({ queryKey: loginKey(id) }),
  );
}

export function useCancelLogin(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete(`/connections/${id}/login`),
    onSettled: () => queryClient.invalidateQueries({ queryKey: loginKey(id) }),
  });
}

/** People and accounts of the network that match `q` (the channel's own search). */
export function useNetworkUsers(connectionId: string, q: string) {
  return useQuery({
    queryKey: ["network-users", connectionId, q],
    queryFn: () => api.get<NetworkUserList>(`/connections/${connectionId}/users?q=${encodeURIComponent(q)}`),
    enabled: connectionId !== "" && q.length >= 2,
    staleTime: 30_000,
  });
}
