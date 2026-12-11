// API contract of the "today" feature: the home screen read model, GET /today.
import { z } from "zod";
import { upcomingDateSchema, reminderSchema } from "./dates.js";
import { journalEntrySchema } from "./journal.js";
import { personSummarySchema } from "./people.js";

/** Days ahead covered by the "dates coming up" block. */
export const TODAY_DATES_DAYS = 14;
/** Reminders due within this many days (or overdue) are shown. */
export const TODAY_REMINDER_DAYS = 7;
/** At most this many people in the "keep in touch" block. */
export const TODAY_KEEP_IN_TOUCH_LIMIT = 10;
/** Entries in the "recent journal" block. */
export const TODAY_JOURNAL_LIMIT = 5;

/** A person whose keep-in-touch interval has run out. */
export const todayKeepInTouchSchema = personSummarySchema.extend({
  /** Days past the due day (0 = due today). */
  daysOverdue: z.number().int().min(0),
});
export type TodayKeepInTouch = z.infer<typeof todayKeepInTouchSchema>;

export const todaySchema = z.object({
  /** Today's calendar date in the account timezone. */
  today: z.iso.date(),
  /** People not in the trash; 0 means a brand-new instance. */
  peopleTotal: z.number().int(),
  upcomingDates: z.array(upcomingDateSchema),
  reminders: z.array(reminderSchema),
  keepInTouch: z.array(todayKeepInTouchSchema),
  recentJournal: z.array(journalEntrySchema),
});
export type Today = z.infer<typeof todaySchema>;
