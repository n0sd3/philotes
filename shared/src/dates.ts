// API contract of the "dates" feature: important dates of people, free reminders,
// upcoming list, month view and notifications. Every export starts with the feature's nouns.
import { z } from "zod";
import { calendarDateSchema, idSchema, listParamsSchema } from "./common.js";

const personRefSchema = z.object({ id: idSchema, displayName: z.string() });

// ---- Important dates -------------------------------------------------------

export const importantDateKindSchema = z.enum(["birthday", "anniversary", "memorial", "custom"]);
export type ImportantDateKind = z.infer<typeof importantDateKindSchema>;

// No defaults here: zod applies defaults even inside .partial(), which would reset fields on PATCH.
const importantDateFields = z.object({
  kind: importantDateKindSchema,
  label: z.string().trim().max(100).nullish(),
  month: z.number().int().min(1).max(12),
  day: z.number().int().min(1).max(31),
  year: z.number().int().min(1).max(9999).nullish(),
  recurring: z.boolean(),
  /** Null: no reminder. */
  remindDaysBefore: z.number().int().min(0).max(365).nullish(),
  notes: z.string().trim().max(2000).nullish(),
});

const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** POST /people/:id/dates. Feb 29 is valid (it falls on Feb 28 in non-leap years). */
export const importantDateCreateInputSchema = importantDateFields
  .extend({ recurring: z.boolean().default(true) })
  .superRefine((value, ctx) => {
    const leapOrUnknown = value.year == null || new Date(Date.UTC(value.year, 1, 29)).getUTCDate() === 29;
    const maxDay = value.month === 2 && !leapOrUnknown ? 28 : MONTH_DAYS[value.month - 1]!;
    if (value.day > maxDay) ctx.addIssue({ code: "custom", path: ["day"], message: "Day does not exist in that month" });
    if (value.kind === "custom" && !value.label) {
      ctx.addIssue({ code: "custom", path: ["label"], message: "A custom date needs a label" });
    }
    if (!value.recurring && value.year == null) {
      ctx.addIssue({ code: "custom", path: ["year"], message: "A non-recurring date needs a year" });
    }
  });
export type ImportantDateCreateInput = z.infer<typeof importantDateCreateInputSchema>;

/** PATCH /dates/:id. The server merges it with the stored date and validates the result as a whole. */
export const importantDateUpdateInputSchema = importantDateFields.partial();
export type ImportantDateUpdateInput = z.infer<typeof importantDateUpdateInputSchema>;

export const importantDateSchema = z.object({
  id: idSchema,
  personId: idSchema,
  kind: importantDateKindSchema,
  label: z.string().nullable(),
  month: z.number().int(),
  day: z.number().int(),
  year: z.number().int().nullable(),
  recurring: z.boolean(),
  remindDaysBefore: z.number().int().nullable(),
  notes: z.string().nullable(),
  /** Next occurrence on or after today (account timezone); null when a one-off date is past. */
  nextOccurrence: calendarDateSchema.nullable(),
  daysUntil: z.number().int().nullable(),
  /** Age or years the next occurrence marks, when the year is known and the date recurs. */
  years: z.number().int().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ImportantDate = z.infer<typeof importantDateSchema>;

// ---- Upcoming --------------------------------------------------------------

export const upcomingParamsSchema = z.object({ days: z.coerce.number().int().min(1).max(366).default(30) });
export type UpcomingParams = z.infer<typeof upcomingParamsSchema>;

/** GET /dates/upcoming: next occurrence of an important date within the window. */
export const upcomingDateSchema = z.object({
  importantDateId: idSchema,
  kind: importantDateKindSchema,
  label: z.string().nullable(),
  person: personRefSchema,
  date: calendarDateSchema,
  daysUntil: z.number().int(),
  years: z.number().int().nullable(),
});
export type UpcomingDate = z.infer<typeof upcomingDateSchema>;

// ---- Reminders -------------------------------------------------------------

export const reminderRecurrenceSchema = z.enum(["none", "weekly", "monthly", "yearly"]);
export type ReminderRecurrence = z.infer<typeof reminderRecurrenceSchema>;

const reminderFields = z.object({
  title: z.string().trim().min(1).max(200),
  notes: z.string().trim().max(2000).nullish(),
  dueOn: calendarDateSchema,
  recurrence: reminderRecurrenceSchema,
  personId: idSchema.nullish(),
});

export const reminderCreateInputSchema = reminderFields.extend({ recurrence: reminderRecurrenceSchema.default("none") });
export type ReminderCreateInput = z.infer<typeof reminderCreateInputSchema>;

export const reminderUpdateInputSchema = reminderFields.partial();
export type ReminderUpdateInput = z.infer<typeof reminderUpdateInputSchema>;

export const reminderStatusSchema = z.enum(["open", "done", "all"]);
export type ReminderStatus = z.infer<typeof reminderStatusSchema>;

export const reminderListParamsSchema = listParamsSchema.extend({
  status: reminderStatusSchema.default("open"),
  personId: idSchema.optional(),
});
export type ReminderListParams = z.infer<typeof reminderListParamsSchema>;

export const reminderSchema = z.object({
  id: idSchema,
  title: z.string(),
  notes: z.string().nullable(),
  dueOn: calendarDateSchema,
  recurrence: reminderRecurrenceSchema,
  doneAt: z.iso.datetime().nullable(),
  person: personRefSchema.nullable(),
  /** Open and due before today (account timezone). */
  overdue: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Reminder = z.infer<typeof reminderSchema>;

// ---- Calendar --------------------------------------------------------------

export const calendarMonthStringSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

/** GET /calendar?month=YYYY-MM; without `month`, the current month in the account timezone. */
export const calendarParamsSchema = z.object({ month: calendarMonthStringSchema.optional() });
export type CalendarParams = z.infer<typeof calendarParamsSchema>;

export const calendarItemSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("date"),
    date: calendarDateSchema,
    importantDateId: idSchema,
    kind: importantDateKindSchema,
    label: z.string().nullable(),
    years: z.number().int().nullable(),
    person: personRefSchema,
  }),
  z.object({
    type: z.literal("reminder"),
    date: calendarDateSchema,
    reminderId: idSchema,
    title: z.string(),
    done: z.boolean(),
    /** A later occurrence of an open recurring reminder, not its current due date. */
    projected: z.boolean(),
    person: personRefSchema.nullable(),
  }),
]);
export type CalendarItem = z.infer<typeof calendarItemSchema>;

export const calendarMonthSchema = z.object({
  month: calendarMonthStringSchema,
  today: calendarDateSchema,
  items: z.array(calendarItemSchema),
});
export type CalendarMonth = z.infer<typeof calendarMonthSchema>;

// ---- Notifications ---------------------------------------------------------

export const notificationKindSchema = z.enum(["date", "reminder", "keep_in_touch"]);
export type NotificationKind = z.infer<typeof notificationKindSchema>;

/** Message keys; the web translates `dates.notifications.messages.<message>` with `params` and the person's name. */
export const notificationMessageSchema = z.enum([
  "date_birthday",
  "date_anniversary",
  "date_memorial",
  "date_custom",
  "reminder",
  "keep_in_touch",
]);
export type NotificationMessage = z.infer<typeof notificationMessageSchema>;

export const notificationParamsSchema = z.record(z.string(), z.union([z.string(), z.number()]));
export type NotificationParams = z.infer<typeof notificationParamsSchema>;

export const notificationSchema = z.object({
  id: idSchema,
  kind: notificationKindSchema,
  message: notificationMessageSchema,
  params: notificationParamsSchema,
  person: personRefSchema.nullable(),
  dueOn: calendarDateSchema,
  readAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type Notification = z.infer<typeof notificationSchema>;

export const notificationListParamsSchema = listParamsSchema.extend({ unread: z.stringbool().optional() });
export type NotificationListParams = z.infer<typeof notificationListParamsSchema>;

/** GET /notifications: the list shape plus the number of unread notifications. */
export type NotificationList = { items: Notification[]; total: number; unread: number };
