// Server state of the dates feature. Keys start with "dates"; mutations also refresh "today",
// whose dashboard shows upcoming dates and due reminders.
import type {
  CalendarMonth,
  ImportantDate,
  ImportantDateCreateInput,
  ListResult,
  NotificationList,
  Reminder,
  ReminderCreateInput,
  ReminderStatus,
  ReminderUpdateInput,
} from "@philotes/shared";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, toQuery } from "../../api/client";

export const datesKeys = {
  all: ["dates"] as const,
  person: (personId: string) => ["dates", "person", personId] as const,
  reminders: (status: ReminderStatus) => ["dates", "reminders", status] as const,
  calendar: (month: string | null) => ["dates", "calendar", month] as const,
  notifications: ["dates", "notifications"] as const,
};

// shortcut: one page of up to 200 reminders, no pager; add paging if someone keeps more open reminders than that.
const PAGE = { limit: 200, offset: 0 };
const NOTIFICATIONS_SHOWN = 20;
const NOTIFICATIONS_REFRESH_MS = 3 * 60 * 1000;

function useInvalidateDates() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: datesKeys.all }),
      queryClient.invalidateQueries({ queryKey: ["today"] }),
    ]);
}

export function usePersonDates(personId: string) {
  return useQuery({
    queryKey: datesKeys.person(personId),
    queryFn: () => api.get<ListResult<ImportantDate>>(`/people/${personId}/dates`),
  });
}

export function useSaveImportantDate(personId: string) {
  const invalidate = useInvalidateDates();
  return useMutation({
    mutationFn: ({ id, input }: { id: string | null; input: ImportantDateCreateInput }) =>
      id ? api.patch<ImportantDate>(`/dates/${id}`, input) : api.post<ImportantDate>(`/people/${personId}/dates`, input),
    onSuccess: invalidate,
  });
}

export function useDeleteImportantDate() {
  const invalidate = useInvalidateDates();
  return useMutation({ mutationFn: (id: string) => api.delete(`/dates/${id}`), onSuccess: invalidate });
}

export function useReminders(status: ReminderStatus) {
  return useQuery({
    queryKey: datesKeys.reminders(status),
    queryFn: () => api.get<ListResult<Reminder>>(`/reminders${toQuery({ status, ...PAGE })}`),
  });
}

export function useSaveReminder() {
  const invalidate = useInvalidateDates();
  return useMutation({
    mutationFn: ({ id, input }: { id: string | null; input: ReminderCreateInput | ReminderUpdateInput }) =>
      id ? api.patch<Reminder>(`/reminders/${id}`, input) : api.post<Reminder>("/reminders", input),
    onSuccess: invalidate,
  });
}

/** Mark done, reopen or delete one reminder. */
export function useReminderAction() {
  const invalidate = useInvalidateDates();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: "done" | "reopen" | "delete" }) =>
      action === "delete" ? api.delete(`/reminders/${id}`) : api.post(`/reminders/${id}/${action}`),
    onSuccess: invalidate,
  });
}

/** `month` null: the current month in the account timezone (the answer says which month it is). */
export function useCalendar(month: string | null) {
  return useQuery({
    queryKey: datesKeys.calendar(month),
    queryFn: () => api.get<CalendarMonth>(`/calendar${toQuery({ month })}`),
    placeholderData: keepPreviousData,
  });
}

export function useNotifications() {
  return useQuery({
    queryKey: datesKeys.notifications,
    queryFn: () => api.get<NotificationList>(`/notifications${toQuery({ limit: NOTIFICATIONS_SHOWN, offset: 0 })}`),
    refetchInterval: NOTIFICATIONS_REFRESH_MS,
    refetchOnWindowFocus: true,
  });
}

/** Marks one notification (id) or all of them (null) as read. */
export function useMarkNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string | null) => api.post(id ? `/notifications/${id}/read` : "/notifications/read-all"),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: datesKeys.notifications }),
  });
}
