import type { TransferImportInput, TransferPreview, TransferPreviewInput, TransferResult } from "@philotes/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";

/** Asks the server what a file would create; nothing is saved. */
export function usePreviewImport() {
  return useMutation({
    mutationFn: (input: TransferPreviewInput) => api.post<TransferPreview>("/transfer/import/preview", input),
  });
}

/** An import can touch people, groups, dates, relationships, reminders and the journal, so every cached query is refreshed. */
export function useImportFile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TransferImportInput) => api.post<TransferResult>("/transfer/import", input),
    onSuccess: () => queryClient.invalidateQueries(),
  });
}
