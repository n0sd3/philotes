import type { AiCapability, AiMessageResult, AiSettings, AiSettingsInput, AiTestResult } from "@philotes/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";

export const aiKeys = { settings: ["ai", "settings"] as const };

/** What serves each capability. Events refetch it; the stale time keeps a long conversation from asking once per bubble. */
export function useAiSettings() {
  return useQuery({ queryKey: aiKeys.settings, queryFn: () => api.get<AiSettings>("/ai/settings"), staleTime: 30_000 });
}

export function useSaveAiSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: AiSettingsInput) => api.put<AiSettings>("/ai/settings", input),
    onSuccess: (settings) => queryClient.setQueryData(aiKeys.settings, settings),
  });
}

export function useAiTest() {
  return useMutation({ mutationFn: (capability: AiCapability) => api.post<AiTestResult>("/ai/test", { capability }) });
}

/** "Transcrever" / "Descrever" on a stored message; the server saves the text with the file and publishes `message`. */
export function useMessageAi(kind: "transcribe" | "describe", conversationId: string, messageId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<AiMessageResult>(`/ai/${kind}/${conversationId}/${encodeURIComponent(messageId)}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["conversations", "messages", conversationId] }),
    // A refusal (off, no model) means the settings the bubble relied on are stale.
    onError: () => void queryClient.invalidateQueries({ queryKey: aiKeys.settings }),
  });
}

/** The settings the server stored, as the input of a PUT (the key is kept: `apiKey` absent). */
export function inputOf(s: AiSettings): AiSettingsInput {
  return { mode: s.mode, local: s.local, external: s.external && { url: s.external.url, models: s.external.models } };
}
