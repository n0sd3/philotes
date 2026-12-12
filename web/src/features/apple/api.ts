// Server state of the apple feature (Reminders and Notes through the iCloud bridge). Every key starts with "apple".
// Nothing here retries by itself: each error state has its own Retry. Anything the owner typed (the bridge token, the
// Apple password and code, a note's text) goes through `useTransientMutation`, so it never stays in the mutation cache.
import type {
  AppleBridgeLink,
  AppleBridgeLinkAnswer,
  AppleBridgeLinkInput,
  AppleCodeInput,
  AppleNote,
  AppleNoteCreateInput,
  AppleNoteFiled,
  AppleNoteFolderAnswer,
  AppleNoteMoveInput,
  AppleNoteRestoreInput,
  AppleNotePage,
  AppleNoteParams,
  AppleReminderCreateInput,
  AppleReminderDetail,
  AppleReminderListAnswer,
  AppleReminderPage,
  AppleReminderParams,
  AppleReminderRef,
  AppleReminderUpdateInput,
  AppleReminderUpdateResult,
  AppleResendInput,
  AppleService,
  AppleSignInInput,
  AppleSignInResult,
  AppleStatus,
} from "@philotes/shared";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, toQuery } from "../../api/client";
import { useTransientMutation } from "../connections/api";
import { SESSION_ERRORS } from "./helpers";

export const appleKeys = {
  all: ["apple"] as const,
  bridge: ["apple", "bridge"] as const,
  status: ["apple", "status"] as const,
  reminders: ["apple", "reminders"] as const,
  reminderLists: ["apple", "reminders", "lists"] as const,
  reminderPage: (params: AppleReminderParams) => ["apple", "reminders", "page", params] as const,
  reminder: (id: string) => ["apple", "reminders", "item", id] as const,
  notes: ["apple", "notes"] as const,
  noteFolders: ["apple", "notes", "folders"] as const,
  notePage: (params: AppleNoteParams) => ["apple", "notes", "page", params] as const,
  note: (id: string) => ["apple", "notes", "item", id] as const,
};

const noRetry = { retry: false } as const;

export function useAppleBridge() {
  return useQuery({ queryKey: appleKeys.bridge, queryFn: () => api.get<AppleBridgeLinkAnswer>("/apple/bridge"), ...noRetry });
}

/** While a first copy or a pass runs, the connections section asks again every few seconds; `paused` while a sign-in step is in flight. */
const STATUS_POLL_MS = 5000;
export function useAppleStatus(paused = false) {
  return useQuery({
    queryKey: appleKeys.status,
    queryFn: () => api.get<AppleStatus>("/apple/status"),
    // The bridge holds its lock for the whole exchange with Apple: a status read meanwhile would time out and show "unreachable".
    refetchOnWindowFocus: !paused,
    refetchInterval: (query) => {
      const sync = query.state.data?.sync;
      return !paused && [sync?.reminders, sync?.notes].some((s) => s && s.phase !== "ready") ? STATUS_POLL_MS : false;
    },
    ...noRetry,
  });
}

// ---- the link and the session ----

function useInvalidateAll() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: appleKeys.all });
}

/** The token lives in the dialog's state alone: never kept, shown back or cached. */
export function useSaveAppleBridge(onDone: (link: AppleBridgeLink) => void) {
  const invalidate = useInvalidateAll();
  return useTransientMutation((input: AppleBridgeLinkInput) => api.put<AppleBridgeLink>("/apple/bridge", input), onDone, invalidate);
}

export function useRemoveAppleBridge() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: () => api.delete("/apple/bridge"), onSettled: invalidate });
}

export function useAppleSignIn(onDone: (result: AppleSignInResult) => void, onFailure: (error: Error) => void) {
  const invalidate = useInvalidateAll();
  return useTransientMutation((input: AppleSignInInput) => api.post<AppleSignInResult>("/apple/sign-in", input), onDone, invalidate, onFailure);
}

export function useAppleCode(onDone: () => void, onFailure: (error: Error) => void) {
  const invalidate = useInvalidateAll();
  return useTransientMutation((input: AppleCodeInput) => api.post<{ state: "alive" }>("/apple/sign-in/code", input), onDone, invalidate, onFailure);
}

export function useAppleResend(onDone: (input: AppleResendInput) => void, onFailure: (error: Error) => void) {
  return useTransientMutation(
    async (input: AppleResendInput) => {
      await api.post("/apple/sign-in/resend", input);
      return input;
    },
    onDone,
    () => undefined,
    onFailure,
  );
}

export function useAppleSignOut() {
  const invalidate = useInvalidateAll();
  return useMutation({ mutationFn: () => api.post("/apple/sign-out"), onSettled: invalidate });
}

// ---- reminders ----

export function useAppleReminderLists(enabled = true) {
  return useQuery({ queryKey: appleKeys.reminderLists, queryFn: () => api.get<AppleReminderListAnswer>("/apple/reminders/lists"), enabled, ...noRetry });
}

export function useAppleReminders(params: AppleReminderParams, enabled = true) {
  return useInfiniteQuery({
    queryKey: appleKeys.reminderPage(params),
    queryFn: ({ pageParam }) => api.get<AppleReminderPage>(`/apple/reminders${toQuery({ ...params, cursor: pageParam })}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
    ...noRetry,
  });
}

/** Read again each time a dialog opens: its etag is what a later write is guarded by. */
export function useAppleReminder(id: string, enabled = true) {
  return useQuery({
    queryKey: appleKeys.reminder(id),
    queryFn: () => api.get<AppleReminderDetail>(`/apple/reminders/${encodeURIComponent(id)}`),
    enabled,
    gcTime: 0,
    refetchOnMount: "always",
    ...noRetry,
  });
}

function useAfterReminderWrite() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: appleKeys.reminders });
    void queryClient.invalidateQueries({ queryKey: appleKeys.status });
  };
}

export function useCreateAppleReminder(onDone: (ref: AppleReminderRef) => void, onFailure: (error: Error) => void) {
  return useTransientMutation((input: AppleReminderCreateInput) => api.post<AppleReminderRef>("/apple/reminders", input), onDone, useAfterReminderWrite(), onFailure);
}

export function useUpdateAppleReminder(onDone: (result: AppleReminderUpdateResult, input: { id: string; input: AppleReminderUpdateInput }) => void, onFailure: (error: Error) => void) {
  const settled = useAfterReminderWrite();
  return useTransientMutation(
    async (variables: { id: string; input: AppleReminderUpdateInput }) => ({ variables, result: await api.patch<AppleReminderUpdateResult>(`/apple/reminders/${encodeURIComponent(variables.id)}`, variables.input) }),
    ({ result, variables }) => onDone(result, variables),
    settled,
    (error) => onFailure(error),
  );
}

export function useDeleteAppleReminder(onDone: () => void, onFailure: (error: Error) => void) {
  return useTransientMutation(({ id, etag }: { id: string; etag: string }) => api.delete(`/apple/reminders/${encodeURIComponent(id)}${toQuery({ etag })}`), onDone, useAfterReminderWrite(), onFailure);
}

// ---- notes ----

export function useAppleNoteFolders(enabled = true) {
  return useQuery({ queryKey: appleKeys.noteFolders, queryFn: () => api.get<AppleNoteFolderAnswer>("/apple/notes/folders"), enabled, ...noRetry });
}

export function useAppleNotes(params: AppleNoteParams, enabled = true) {
  return useInfiniteQuery({
    queryKey: appleKeys.notePage(params),
    queryFn: ({ pageParam }) => api.get<AppleNotePage>(`/apple/notes${toQuery({ ...params, cursor: pageParam })}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
    ...noRetry,
  });
}

export function useAppleNote(id: string, enabled = true) {
  return useQuery({ queryKey: appleKeys.note(id), queryFn: () => api.get<AppleNote>(`/apple/notes/${encodeURIComponent(id)}`), enabled, gcTime: 0, ...noRetry });
}

function useAfterNoteWrite() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: appleKeys.notes });
}

/** A write that failed because of the session (signed out, token refused, bridge gone): the status says what state it is in now. */
function useNoticeSession(onFailure: (error: Error) => void) {
  const queryClient = useQueryClient();
  return (error: Error) => {
    if (error instanceof ApiError && SESSION_ERRORS.includes(error.code)) void queryClient.invalidateQueries({ queryKey: appleKeys.status });
    onFailure(error);
  };
}

/** The text lives in the dialog's state alone, not in the mutation cache. */
export function useCreateAppleNote(onDone: (note: AppleNote) => void, onFailure: (error: Error) => void) {
  return useTransientMutation((input: AppleNoteCreateInput) => api.post<AppleNote>("/apple/notes", input), onDone, useAfterNoteWrite(), useNoticeSession(onFailure));
}

export type NoteFiling = { id: string } & ({ action: "move"; input: AppleNoteMoveInput } | { action: "restore"; input: AppleNoteRestoreInput } | { action: "trash" });

/** Move, trash and restore: the three ways a note changes folder. */
export function useFileAppleNote(onDone: (filed: AppleNoteFiled, filing: NoteFiling) => void, onFailure: (error: Error) => void) {
  return useTransientMutation(
    async (filing: NoteFiling) => ({
      filing,
      filed: await api.post<AppleNoteFiled>(`/apple/notes/${encodeURIComponent(filing.id)}/${filing.action}`, filing.action === "trash" ? undefined : filing.input),
    }),
    ({ filed, filing }) => onDone(filed, filing),
    useAfterNoteWrite(),
    useNoticeSession(onFailure),
  );
}

/** The heartbeat of a visible page; the server forwards at most one per service every 25 s and never fails because of the bridge. */
export const beatApple = (service: AppleService) => api.post<{ forwarded: boolean }>("/apple/sync", { service });
