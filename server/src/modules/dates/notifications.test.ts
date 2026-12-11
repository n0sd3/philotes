import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { account, importantDates, notifications, people, reminders } from "../../db/schema.js";
import { reminderNotificationsJob } from "../../scheduler/reminderNotifications.js";
import { useTestApp } from "../../test/helpers.js";

const ctx = useTestApp();
const UNKNOWN_ID = "01900000-0000-7000-8000-000000000000";
const NOW = new Date("2027-03-10T12:00:00Z"); // today is 2027-03-10 in UTC

async function addPerson(values: Partial<typeof people.$inferInsert> & { displayName: string }): Promise<string> {
  const [row] = await ctx.db.insert(people).values(values).returning({ id: people.id });
  return row!.id;
}

const runJob = (now = NOW) => reminderNotificationsJob.run({ db: ctx.db, log: ctx.app.log, now });

async function keys(): Promise<string[]> {
  const rows = await ctx.db.select({ key: notifications.occurrenceKey }).from(notifications);
  return rows.map((r) => r.key).sort();
}

describe("reminderNotificationsJob", () => {
  it("creates each kind of notification once, however often it runs", async () => {
    await ctx.signUpOwner();
    const ana = await addPerson({ displayName: "Ana Example" });
    const trashed = await addPerson({ displayName: "Trashed Example", deletedAt: NOW, keepInTouchDays: 1 });
    const [soon, tooEarly] = await ctx.db
      .insert(importantDates)
      .values([
        { personId: ana, kind: "birthday", month: 3, day: 14, year: 1990, remindDaysBefore: 7 },
        { personId: ana, kind: "anniversary", month: 3, day: 14, remindDaysBefore: 2 },
        { personId: ana, kind: "memorial", month: 3, day: 11 },
        { personId: trashed, kind: "birthday", month: 3, day: 10, remindDaysBefore: 0 },
      ])
      .returning({ id: importantDates.id });
    const [due] = await ctx.db
      .insert(reminders)
      .values([
        { title: "Call the bank", dueOn: "2027-03-10" },
        { title: "Tomorrow", dueOn: "2027-03-11" },
        { title: "Done already", dueOn: "2027-03-01", doneAt: NOW },
        { title: "Trashed person", dueOn: "2027-03-01", personId: trashed },
      ])
      .returning({ id: reminders.id });
    const lapsed = await addPerson({ displayName: "Bruno Example", keepInTouchDays: 30, lastContactAt: new Date("2027-02-01T10:00:00Z") });
    await addPerson({ displayName: "Recent Example", keepInTouchDays: 30, lastContactAt: new Date("2027-03-01T10:00:00Z") });
    const never = await addPerson({ displayName: "New Example", keepInTouchDays: 7, createdAt: new Date("2027-03-01T10:00:00Z") });

    await runJob();
    await runJob();
    expect(await keys()).toEqual(
      [
        `date:${soon!.id}:2027-03-14`,
        `reminder:${due!.id}:2027-03-10`,
        `keep_in_touch:${lapsed}:2027-03-03`,
        `keep_in_touch:${never}:2027-03-08`,
      ].sort(),
    );

    // Two days later the anniversary enters its window and "Tomorrow" is due; nothing is duplicated.
    await runJob(new Date("2027-03-12T12:00:00Z"));
    const later = await keys();
    expect(later).toHaveLength(6);
    expect(later).toContain(`date:${tooEarly!.id}:2027-03-14`);
  });

  it("uses the account timezone for today", async () => {
    await ctx.signUpOwner();
    await ctx.db.update(account).set({ timezone: "Asia/Tokyo" });
    await ctx.db.insert(reminders).values({ title: "Tokyo morning", dueOn: "2027-03-11" });
    await runJob(new Date("2027-03-10T14:00:00Z")); // 23:00 in Tokyo
    expect(await keys()).toEqual([]);
    await runJob(new Date("2027-03-10T15:30:00Z")); // 00:30 on the 11th in Tokyo
    expect((await keys()).length).toBe(1);
  });
});

describe("notifications", () => {
  it("lists notifications with an unread count and marks them read", async () => {
    const owner = await ctx.signUpOwner();
    const ana = await addPerson({ displayName: "Ana Example", keepInTouchDays: 10, createdAt: new Date("2027-01-01T00:00:00Z") });
    await ctx.db.insert(importantDates).values({ personId: ana, kind: "birthday", month: 3, day: 12, year: 1990, remindDaysBefore: 3 });
    await ctx.db.insert(reminders).values({ title: "Call the bank", dueOn: "2027-03-09" });
    await runJob();

    const list = (await owner.inject({ url: "/api/v1/notifications" })).json();
    expect(list.total).toBe(3);
    expect(list.unread).toBe(3);
    const byMessage = Object.fromEntries(list.items.map((n: { message: string }) => [n.message, n]));
    expect(byMessage.date_birthday).toMatchObject({ kind: "date", params: { years: 37 }, dueOn: "2027-03-12", person: { id: ana, displayName: "Ana Example" }, readAt: null });
    expect(byMessage.reminder).toMatchObject({ kind: "reminder", params: { title: "Call the bank" }, person: null });
    expect(byMessage.keep_in_touch).toMatchObject({ kind: "keep_in_touch", params: { days: 10 }, dueOn: "2027-01-11" });

    const read = await owner.inject({ method: "POST", url: `/api/v1/notifications/${byMessage.reminder.id}/read` });
    expect(read.statusCode).toBe(204);
    const unread = (await owner.inject({ url: "/api/v1/notifications?unread=true" })).json();
    expect(unread).toMatchObject({ total: 2, unread: 2 });
    expect((await owner.inject({ url: "/api/v1/notifications?unread=false" })).json()).toMatchObject({ total: 3, unread: 2 });

    expect((await owner.inject({ method: "POST", url: "/api/v1/notifications/read-all" })).statusCode).toBe(204);
    expect((await owner.inject({ url: "/api/v1/notifications" })).json()).toMatchObject({ total: 3, unread: 0 });

    await ctx.db.update(people).set({ deletedAt: new Date() }).where(eq(people.id, ana));
    expect((await owner.inject({ url: "/api/v1/notifications" })).json().total).toBe(1);
  });

  it("answers 404 for unknown ids and validates the query", async () => {
    const owner = await ctx.signUpOwner();
    for (const id of [UNKNOWN_ID, "not-a-uuid"]) {
      expect((await owner.inject({ method: "POST", url: `/api/v1/notifications/${id}/read` })).statusCode).toBe(404);
    }
    expect((await owner.inject({ url: "/api/v1/notifications?unread=maybe" })).statusCode).toBe(400);
  });
});
