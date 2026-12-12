// Server state of the apple feature (Reminders and Notes through the iCloud bridge). Every key starts with "apple".
// Nothing here retries by itself: each error state has its own Retry. Anything the owner typed (the bridge token, the
// Apple password and code, a note's text) goes through `useTransientMutation`, so it never stays in the mutation cache.
import {
  errorEnvelopeSchema,
  APPLE_DRIVE_UPLOAD_NAME_HEADER,
  type AppleDriveCreateFolderInput,
  type AppleDriveEtagInput,
  type AppleDriveFolder,
  type AppleDriveItem,
  type AppleDriveList,
  type AppleDriveMoveInput,
  type AppleDriveRenameInput,
  type AppleDriveStorage,
  type ApplePhotoCounts,
  type ApplePhotoPage,
} from "@philotes/shared";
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
import { useState } from "react";
import { api, ApiError, toQuery } from "../../api/client";
import { useTransientMutation } from "../connections/api";
import { SESSION_ERRORS } from "./helpers";
import type { PhotoScope } from "./photoHelpers";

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
  drive: ["apple", "drive"] as const,
  driveFolder: (parent: string) => ["apple", "drive", "folder", parent] as const,
  driveRecents: ["apple", "drive", "recents"] as const,
  driveTrash: ["apple", "drive", "trash"] as const,
  driveStorage: ["apple", "drive", "storage"] as const,
  photoCounts: ["apple", "photos", "counts"] as const,
  photoPage: (scope: PhotoScope) => ["apple", "photos", "page", scope] as const,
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
      return !paused && [sync?.reminders, sync?.notes, sync?.drive, sync?.photos].some((s) => s && s.phase !== "ready") ? STATUS_POLL_MS : false;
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

// ---- iCloud Drive ----

export function useAppleDriveFolder(parent: string, enabled = true) {
  return useQuery({ queryKey: appleKeys.driveFolder(parent), queryFn: () => api.get<AppleDriveFolder>(`/apple/drive/items${toQuery({ parent })}`), enabled, ...noRetry });
}

/** Recents and Recently Deleted go to Apple on every call: they load when their view opens, never on the heartbeat. */
export function useAppleDriveList(view: "recents" | "trash", enabled: boolean) {
  return useQuery({
    queryKey: view === "recents" ? appleKeys.driveRecents : appleKeys.driveTrash,
    queryFn: () => api.get<AppleDriveList>(`/apple/drive/${view}`),
    enabled,
    staleTime: 0,
    refetchOnMount: "always",
    ...noRetry,
  });
}

export function useAppleDriveStorage(enabled: boolean) {
  return useQuery({ queryKey: appleKeys.driveStorage, queryFn: () => api.get<AppleDriveStorage>("/apple/drive/storage"), enabled, ...noRetry });
}

export type DriveWrite =
  | { kind: "folder"; input: AppleDriveCreateFolderInput }
  | { kind: "rename"; id: string; input: AppleDriveRenameInput }
  | { kind: "move"; id: string; input: AppleDriveMoveInput }
  | { kind: "trash"; id: string; input: AppleDriveEtagInput }
  | { kind: "restore"; id: string; input: AppleDriveEtagInput };

const driveWritePath = (w: DriveWrite) => {
  if (w.kind === "folder") return "/apple/drive/folders";
  const id = encodeURIComponent(w.id);
  return w.kind === "restore" ? `/apple/drive/trash/${id}/restore` : `/apple/drive/items/${id}/${w.kind}`;
};

/**
 * Every Drive write. The ids of the items it is running for are in `busy`, so a row can disable its own actions while
 * other rows stay usable. Whatever the outcome, every Drive query is read again: nothing stale stays on screen.
 */
export function useDriveWrite(onDone: (write: DriveWrite) => void, onFailure: (error: Error) => void) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const mark = (id: string | null, on: boolean) => {
    if (id === null) return;
    setBusy((old) => {
      const next = new Set(old);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const mutation = useTransientMutation(
    async (write: DriveWrite) => {
      const id = write.kind === "folder" ? null : write.id;
      mark(id, true);
      try {
        await api.post(driveWritePath(write), write.input);
        return write;
      } finally {
        mark(id, false);
      }
    },
    onDone,
    () => void queryClient.invalidateQueries({ queryKey: appleKeys.drive }),
    (error) => {
      if (error instanceof ApiError && (SESSION_ERRORS.includes(error.code) || error.code === "APPLE_NOT_SYNCED")) void queryClient.invalidateQueries({ queryKey: appleKeys.status });
      onFailure(error);
    },
  );
  return { ...mutation, busy };
}

export type UploadCallbacks = { onProgress: (fraction: number) => void; /** The last byte has left the browser. */ onSent: () => void };

/** An XMLHttpRequest, because `fetch` cannot report how much of the body has gone out. The body is the `File` itself, never read into memory. */
export function uploadDriveFile(parent: string, name: string, file: File, on: UploadCallbacks): { promise: Promise<AppleDriveItem>; cancel: () => void } {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<AppleDriveItem>((resolve, reject) => {
    xhr.open("POST", `/api/v1/apple/drive/upload${toQuery({ parent })}`);
    xhr.setRequestHeader("accept", "application/json");
    xhr.setRequestHeader("content-type", "application/octet-stream");
    xhr.setRequestHeader("x-philotes-request", "1");
    xhr.setRequestHeader(APPLE_DRIVE_UPLOAD_NAME_HEADER, encodeURIComponent(name));
    xhr.upload.onprogress = (e) => e.lengthComputable && on.onProgress(e.total === 0 ? 1 : e.loaded / e.total);
    xhr.upload.onload = on.onSent;
    xhr.onload = () => {
      let data: unknown = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        // An answer that is not JSON is reported by its status below.
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(data as AppleDriveItem);
      const envelope = errorEnvelopeSchema.safeParse(data);
      if (envelope.success) reject(new ApiError(xhr.status, envelope.data.error.code, envelope.data.error.message, envelope.data.error.details));
      else reject(new ApiError(xhr.status, "HTTP_ERROR", xhr.statusText));
    };
    xhr.onerror = () => reject(new ApiError(0, "NETWORK_ERROR", "Network error"));
    xhr.onabort = () => reject(new ApiError(0, "UPLOAD_CANCELLED", "Cancelled"));
    xhr.send(file);
  });
  return { promise, cancel: () => xhr.abort() };
}

// ---- iCloud Photos (read only) ----

export function useApplePhotoCounts(enabled = true) {
  return useQuery({ queryKey: appleKeys.photoCounts, queryFn: () => api.get<ApplePhotoCounts>("/apple/photos/counts"), enabled, ...noRetry });
}

export function useApplePhotos(scope: PhotoScope) {
  return useInfiniteQuery({
    queryKey: appleKeys.photoPage(scope),
    queryFn: ({ pageParam }) => api.get<ApplePhotoPage>(`${"album" in scope ? `/apple/photos/albums/${encodeURIComponent(scope.album)}` : "/apple/photos"}${toQuery({ ...("view" in scope && { view: scope.view }), cursor: pageParam })}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    ...noRetry,
  });
}
