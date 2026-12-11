import type { Account, ChangePasswordInput, ListResult, Session, UpdateSettingsInput } from "@philotes/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";
import { authKeys } from "../../app/auth";

/** Saves profile/preferences; the new account replaces `me`, so theme and language apply at once. */
export function useUpdateSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateSettingsInput) => api.patch<Account>("/settings", input),
    onSuccess: (account) => queryClient.setQueryData(authKeys.me, account),
  });
}

export function useChangePassword() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ChangePasswordInput) => api.post("/auth/password", input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: authKeys.sessions }),
  });
}

export function useSessions() {
  return useQuery({ queryKey: authKeys.sessions, queryFn: () => api.get<ListResult<Session>>("/auth/sessions") });
}

export function useRevokeSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/auth/sessions/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: authKeys.sessions }),
  });
}
