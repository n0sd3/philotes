import {
  mailLoginTestSchema,
  type MailAccount,
  type MailAccountCreateInput,
  type MailAccountList,
  type MailDeleteResult,
  type MailFlagName,
  type MailFlagsResult,
  type MailFolderCount,
  type MailFolderList,
  type MailLoginTest,
  type MailMessage,
  type MailMessagePage,
  type MailMoveResult,
  type MailSendInput,
  type MailSendResult,
  type MailUnread,
  type PersonMailList,
} from "@philotes/shared";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, toQuery } from "../../api/client";
import { useTransientMutation } from "../connections/api";

// Every key starts with "mail": the event stream refetches by these prefixes (conversations/events.ts).
export const mailKeys = {
  all: ["mail"] as const,
  accounts: ["mail", "accounts"] as const,
  folders: (accountId: string) => ["mail", "folders", accountId] as const,
  list: (accountId: string, folderId: string, q: string) => ["mail", "list", accountId, folderId, q] as const,
  message: (accountId: string, folderId: string, uidValidity: string, uid: number) => ["mail", "message", accountId, folderId, uidValidity, uid] as const,
  unread: ["mail", "unread"] as const,
  person: (personId: string) => ["mail", "person", personId] as const,
};

const base = (accountId: string) => `/mail/accounts/${accountId}`;
const messagePath = (accountId: string, folderId: string, uidValidity: string, uid: number) => `${base(accountId)}/folders/${folderId}/messages/${uidValidity}/${uid}`;

/** Where an attachment is downloaded from (a plain link: the server streams it with its own headers). */
export const attachmentUrl = (accountId: string, folderId: string, uidValidity: string, uid: number, part: string) =>
  `/api/v1${messagePath(accountId, folderId, uidValidity, uid)}/attachments/${part}`;

/** Every mail query has its own Retry button: nothing retries by itself against a provider. */
export function useMailAccounts() {
  return useQuery({ queryKey: mailKeys.accounts, queryFn: () => api.get<MailAccountList>("/mail/accounts"), retry: false });
}

export function useMailFolders(accountId: string, enabled = true) {
  return useQuery({ queryKey: mailKeys.folders(accountId), queryFn: () => api.get<MailFolderList>(`${base(accountId)}/folders`), enabled: enabled && accountId !== "", retry: false });
}

/** Pages of a folder (or of a search in it), newest first; `nextBefore` of a page asks for the next older one. */
export function useMailList(accountId: string, folderId: string, q: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: mailKeys.list(accountId, folderId, q),
    queryFn: ({ pageParam }) => api.get<MailMessagePage>(`${base(accountId)}/folders/${folderId}/messages${toQuery({ before: pageParam, q: q || undefined })}`),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled: enabled && accountId !== "" && folderId !== "",
    retry: false,
  });
}

/** A message's content cannot change, so it is never refetched by itself. */
export function useMailMessage(accountId: string, folderId: string, uidValidity: string, uid: number, enabled = true) {
  return useQuery({
    queryKey: mailKeys.message(accountId, folderId, uidValidity, uid),
    queryFn: () => api.get<MailMessage>(messagePath(accountId, folderId, uidValidity, uid)),
    enabled,
    staleTime: Infinity,
    retry: false,
  });
}

export function useMailUnread() {
  return useQuery({ queryKey: mailKeys.unread, queryFn: () => api.get<MailUnread>("/mail/unread"), retry: false });
}

export function usePersonMail(personId: string, enabled: boolean) {
  return useQuery({ queryKey: mailKeys.person(personId), queryFn: () => api.get<PersonMailList>(`/people/${personId}/email`), enabled, retry: false });
}

// ---- accounts ----

function useInvalidateAccounts() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: mailKeys.all });
}

/** `details.test` of a refused login: one result per service. */
export function loginTestOf(error: unknown): MailLoginTest | null {
  if (!(error instanceof ApiError) || error.code !== "MAIL_LOGIN_FAILED") return null;
  const parsed = mailLoginTestSchema.safeParse(error.details?.test);
  return parsed.success ? parsed.data : null;
}

/** The password lives in the dialog's state only: the variables never stay in the mutation cache (see connections/api.ts). */
export function useCreateAccount(onDone: (account: MailAccount) => void) {
  const invalidate = useInvalidateAccounts();
  return useTransientMutation(
    (input: MailAccountCreateInput) => api.post<MailAccount>("/mail/accounts", input),
    onDone,
    () => void invalidate(),
  );
}

export function useUpdateAccountPassword(accountId: string, onDone: (account: MailAccount) => void) {
  const invalidate = useInvalidateAccounts();
  return useTransientMutation(
    (input: { password: string }) => api.patch<MailAccount>(base(accountId), input),
    onDone,
    () => void invalidate(),
  );
}

export function useTestAccount() {
  const invalidate = useInvalidateAccounts();
  return useMutation({ mutationFn: (accountId: string) => api.post<MailLoginTest>(`${base(accountId)}/test`), onSettled: () => void invalidate() });
}

export function useDeleteAccount() {
  const invalidate = useInvalidateAccounts();
  return useMutation({ mutationFn: (accountId: string) => api.delete(base(accountId)), onSuccess: () => invalidate() });
}

// ---- actions on messages ----

type Selection = { accountId: string; folderId: string; uidValidity: string; uids: number[] };

/** Applies the counts an action answered with, so the folder list is right before it is fetched again. */
function useApplyCounts() {
  const queryClient = useQueryClient();
  return (accountId: string, counts: MailFolderCount[]) => {
    queryClient.setQueryData<MailFolderList>(mailKeys.folders(accountId), (old) =>
      old && {
        items: old.items.map((f) => {
          const count = counts.find((c) => c.folderId === f.id);
          return count ? { ...f, messages: count.messages, unseen: count.unseen } : f;
        }),
      },
    );
    void queryClient.invalidateQueries({ queryKey: ["mail", "list", accountId] });
  };
}

export function useFlagMessages() {
  const apply = useApplyCounts();
  return useMutation({
    mutationFn: ({ accountId, folderId, uidValidity, uids, add = [], remove = [] }: Selection & { add?: MailFlagName[]; remove?: MailFlagName[] }) =>
      api.post<MailFlagsResult>(`${base(accountId)}/folders/${folderId}/flags`, { uidValidity, uids, add, remove }),
    onSuccess: (result, vars) => apply(vars.accountId, result.counts),
  });
}

export type MoveTarget = { role: "archive" | "trash" | "junk" | "inbox" } | { folderId: string };

export function useMoveMessages() {
  const apply = useApplyCounts();
  return useMutation({
    mutationFn: ({ accountId, folderId, uidValidity, uids, to }: Selection & { to: MoveTarget }) =>
      api.post<MailMoveResult>(`${base(accountId)}/folders/${folderId}/move`, { uidValidity, uids, to }),
    onSuccess: (result, vars) => apply(vars.accountId, result.counts),
  });
}

export function useDeleteMessages() {
  const apply = useApplyCounts();
  return useMutation({
    mutationFn: ({ accountId, folderId, uidValidity, uids }: Selection) => api.post<MailDeleteResult>(`${base(accountId)}/folders/${folderId}/delete`, { uidValidity, uids }),
    onSuccess: (result, vars) => apply(vars.accountId, result.counts),
  });
}

// ---- sending ----

export type SendFiles = File[];

/** `payload` goes before the files: the server reads it first and refuses a file that arrives ahead of it. */
export function sendMail(accountId: string, payload: MailSendInput, files: SendFiles) {
  const form = new FormData();
  form.append("payload", JSON.stringify(payload));
  for (const file of files) form.append("attachments", file, file.name);
  return api.post<MailSendResult>(`${base(accountId)}/send`, form);
}

/** The variables hold the body and the files: they are dropped from the mutation cache as soon as the send settles (see connections/api.ts). */
export function useSendMail(onSent: (result: MailSendResult) => void, onFailure: (error: Error) => void) {
  const queryClient = useQueryClient();
  return useTransientMutation(
    ({ accountId, payload, files }: { accountId: string; payload: MailSendInput; files: SendFiles }) => sendMail(accountId, payload, files),
    onSent,
    () => void queryClient.invalidateQueries({ queryKey: ["mail", "list"] }),
    onFailure,
  );
}
