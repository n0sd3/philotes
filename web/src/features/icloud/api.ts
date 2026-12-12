// Server state of the icloud feature. Every key starts with "icloud". Nothing here retries by itself against Apple:
// each error state has its own Retry. Anything the owner typed (password, event text) goes through
// `useTransientMutation`, so it never stays in the mutation cache.
import {
  icloudLoginTestSchema,
  type IcloudAccount,
  type IcloudAccountCreateInput,
  type IcloudAccountList,
  type IcloudCalendar,
  type IcloudCalendarList,
  type IcloudCalendarUpdateInput,
  type IcloudContactsImportInput,
  type IcloudContactsPreview,
  type IcloudContactsResult,
  type IcloudEventCreateInput,
  type IcloudEventList,
  type IcloudEventRef,
  type IcloudEventSeries,
  type IcloudEventUpdateInput,
  type IcloudLoginTest,
} from "@philotes/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, toQuery } from "../../api/client";
import { useTransientMutation } from "../connections/api";
import { isAccountProblem } from "./errors";

export const icloudKeys = {
  all: ["icloud"] as const,
  accounts: ["icloud", "accounts"] as const,
  calendars: ["icloud", "calendars"] as const,
  events: (month: string) => ["icloud", "events", month] as const,
  series: (calendarId: string, resource: string) => ["icloud", "series", calendarId, resource] as const,
};

/** A refused password: the account list says in what state the account is now. */
function noticeAccountProblem(queryClient: QueryClient, error: unknown) {
  if (isAccountProblem(error)) void queryClient.invalidateQueries({ queryKey: icloudKeys.accounts });
}

async function guarded<T>(queryClient: QueryClient, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    noticeAccountProblem(queryClient, error);
    throw error;
  }
}

const eventPath = (calendarId: string, resource: string) => `/icloud/calendars/${calendarId}/events/${resource}`;

export function useIcloudAccounts() {
  return useQuery({ queryKey: icloudKeys.accounts, queryFn: () => api.get<IcloudAccountList>("/icloud/accounts"), retry: false });
}

export function useIcloudCalendars(enabled = true) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: icloudKeys.calendars,
    queryFn: () => guarded(queryClient, () => api.get<IcloudCalendarList>("/icloud/calendars")),
    enabled,
    retry: false,
  });
}

/** `month` is the month the page shows (`YYYY-MM`, in the account time zone). */
export function useIcloudEvents(month: string | undefined, enabled = true) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: icloudKeys.events(month ?? ""),
    queryFn: () => guarded(queryClient, () => api.get<IcloudEventList>(`/icloud/events${toQuery({ month })}`)),
    enabled: enabled && !!month,
    retry: false,
  });
}

/** The series is read again each time a dialog opens: its etag is what a later write is guarded by. */
export function useIcloudSeries(calendarId: string, resource: string, enabled = true) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: icloudKeys.series(calendarId, resource),
    queryFn: () => guarded(queryClient, () => api.get<IcloudEventSeries>(eventPath(calendarId, resource))),
    enabled,
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
  });
}

// ---- accounts ----

/** `details.test` of a refused login: one result per service. */
export function loginTestOf(error: unknown): IcloudLoginTest | null {
  if (!(error instanceof ApiError) || error.code !== "ICLOUD_LOGIN_FAILED") return null;
  const parsed = icloudLoginTestSchema.safeParse(error.details?.test);
  return parsed.success ? parsed.data : null;
}

export function useCreateIcloudAccount(onDone: (account: IcloudAccount) => void) {
  const queryClient = useQueryClient();
  return useTransientMutation(
    (input: IcloudAccountCreateInput) => api.post<IcloudAccount>("/icloud/accounts", input),
    onDone,
    () => void queryClient.invalidateQueries({ queryKey: icloudKeys.all }),
  );
}

export function useUpdateIcloudPassword(accountId: string, onDone: (account: IcloudAccount) => void) {
  const queryClient = useQueryClient();
  return useTransientMutation(
    (input: { password: string }) => api.patch<IcloudAccount>(`/icloud/accounts/${accountId}`, input),
    onDone,
    () => void queryClient.invalidateQueries({ queryKey: icloudKeys.all }),
  );
}

export function useTestIcloudAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (accountId: string) => api.post<IcloudLoginTest>(`/icloud/accounts/${accountId}/test`),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: icloudKeys.all }),
  });
}

export function useDeleteIcloudAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (accountId: string) => api.delete(`/icloud/accounts/${accountId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: icloudKeys.all }),
  });
}

// ---- calendars and events ----

export function useUpdateIcloudCalendar() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: IcloudCalendarUpdateInput }) => api.patch<IcloudCalendar>(`/icloud/calendars/${id}`, input),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: icloudKeys.all }),
  });
}

function useAfterWrite() {
  const queryClient = useQueryClient();
  return {
    settled: () => void queryClient.invalidateQueries({ queryKey: ["icloud", "events"] }),
    failed: (error: unknown) => noticeAccountProblem(queryClient, error),
  };
}

type Save = { calendarId: string; resource: string | null; input: IcloudEventCreateInput | IcloudEventUpdateInput };

/** Create (resource null) or edit. The text lives in the dialog's state alone, not in the mutation cache. */
export function useSaveIcloudEvent(onDone: (ref: IcloudEventRef) => void, onFailure: (error: Error) => void) {
  const { settled, failed } = useAfterWrite();
  return useTransientMutation(
    ({ calendarId, resource, input }: Save) =>
      resource ? api.patch<IcloudEventRef>(eventPath(calendarId, resource), input) : api.post<IcloudEventRef>(`/icloud/calendars/${calendarId}/events`, input),
    onDone,
    settled,
    (error) => {
      failed(error);
      onFailure(error);
    },
  );
}

export function useDeleteIcloudEvent(onDone: () => void, onFailure: (error: Error) => void) {
  const { settled, failed } = useAfterWrite();
  return useTransientMutation(
    ({ calendarId, resource, etag }: { calendarId: string; resource: string; etag: string }) =>
      api.delete(`${eventPath(calendarId, resource)}${toQuery({ etag })}`),
    onDone,
    settled,
    (error) => {
      failed(error);
      onFailure(error);
    },
  );
}

// ---- contacts ----

/** Reading the cards can take a while. */
export function usePreviewIcloudContacts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (accountId: string) => guarded(queryClient, () => api.post<IcloudContactsPreview>(`/icloud/accounts/${accountId}/contacts/preview`)),
  });
}

/** An import can create people, groups and dates: every cached query is refreshed, as any import does. */
export function useImportIcloudContacts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ accountId, input }: { accountId: string; input: IcloudContactsImportInput }) =>
      api.post<IcloudContactsResult>(`/icloud/accounts/${accountId}/contacts/import`, input),
    onSuccess: () => queryClient.invalidateQueries(),
  });
}
