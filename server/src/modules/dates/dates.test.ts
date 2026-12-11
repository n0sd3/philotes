import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { people, reminders } from "../../db/schema.js";
import { type Inject, useTestApp } from "../../test/helpers.js";
import { addDays, parseDate, todayIn } from "./occurrence.js";

const ctx = useTestApp();
const UNKNOWN_ID = "01900000-0000-7000-8000-000000000000";

async function addPerson(displayName: string, deleted = false): Promise<string> {
  const [row] = await ctx.db
    .insert(people)
    .values({ displayName, deletedAt: deleted ? new Date() : null })
    .returning({ id: people.id });
  return row!.id;
}

/** The owner's timezone is UTC by default. */
const today = () => todayIn("UTC", new Date());

function postDate(owner: { inject: Inject }, personId: string, payload: Record<string, unknown>) {
  return owner.inject({ method: "POST", url: `/api/v1/people/${personId}/dates`, payload });
}

describe("important dates", () => {
  it("requires a session", async () => {
    await ctx.signUpOwner();
    expect((await ctx.app.inject({ url: "/api/v1/dates/upcoming" })).statusCode).toBe(401);
  });

  it("creates, lists, updates and deletes a date with its next occurrence and age", async () => {
    const owner = await ctx.signUpOwner();
    const ana = await addPerson("Ana Example");
    const target = parseDate(addDays(today(), 5));
    // 28 years: a multiple of 4, so a Feb 29 target stays valid.
    const created = await postDate(owner, ana, { kind: "birthday", month: target.month, day: target.day, year: target.year - 28, remindDaysBefore: 3 });
    expect(created.statusCode).toBe(201);
    const date = created.json();
    expect(date).toMatchObject({ personId: ana, kind: "birthday", recurring: true, daysUntil: 5, years: 28, remindDaysBefore: 3 });
    expect(date.nextOccurrence).toBe(addDays(today(), 5));

    const list = (await owner.inject({ url: `/api/v1/people/${ana}/dates` })).json();
    expect(list.total).toBe(1);
    expect(list.items[0].id).toBe(date.id);

    const updated = await owner.inject({ method: "PATCH", url: `/api/v1/dates/${date.id}`, payload: { notes: "Likes tea", remindDaysBefore: null } });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ notes: "Likes tea", remindDaysBefore: null, kind: "birthday", recurring: true });

    expect((await owner.inject({ method: "DELETE", url: `/api/v1/dates/${date.id}` })).statusCode).toBe(204);
    expect((await owner.inject({ method: "DELETE", url: `/api/v1/dates/${date.id}` })).statusCode).toBe(404);
  });

  it("validates input, also after merging a change into the stored date", async () => {
    const owner = await ctx.signUpOwner();
    const ana = await addPerson("Ana Example");
    for (const payload of [
      { kind: "custom", month: 5, day: 1 },
      { kind: "anniversary", month: 2, day: 30 },
      { kind: "anniversary", month: 4, day: 31 },
      { kind: "anniversary", month: 2, day: 29, year: 2023 },
      { kind: "memorial", month: 5, day: 1, recurring: false },
      { kind: "birthday", month: 13, day: 1 },
    ]) {
      const res = await postDate(owner, ana, payload);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe("VALIDATION_ERROR");
    }
    // Feb 29 without a year, or in a leap year, is valid.
    expect((await postDate(owner, ana, { kind: "anniversary", month: 2, day: 29, year: 2024 })).statusCode).toBe(201);
    const date = (await postDate(owner, ana, { kind: "memorial", month: 5, day: 1 })).json();
    for (const payload of [{ kind: "custom" }, { recurring: false }, { month: 2, day: 31 }]) {
      expect((await owner.inject({ method: "PATCH", url: `/api/v1/dates/${date.id}`, payload })).statusCode).toBe(400);
    }
    const once = await owner.inject({ method: "PATCH", url: `/api/v1/dates/${date.id}`, payload: { recurring: false, year: 2020 } });
    expect(once.json()).toMatchObject({ recurring: false, year: 2020, nextOccurrence: null, daysUntil: null, years: null });
  });

  it("allows one birthday per person, on create and on update", async () => {
    const owner = await ctx.signUpOwner();
    const ana = await addPerson("Ana Example");
    const bruno = await addPerson("Bruno Example");
    expect((await postDate(owner, ana, { kind: "birthday", month: 1, day: 2 })).statusCode).toBe(201);
    const dup = await postDate(owner, ana, { kind: "birthday", month: 3, day: 4 });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe("BIRTHDAY_EXISTS");
    expect((await postDate(owner, bruno, { kind: "birthday", month: 3, day: 4 })).statusCode).toBe(201);

    const wedding = (await postDate(owner, ana, { kind: "anniversary", month: 6, day: 7 })).json();
    const change = await owner.inject({ method: "PATCH", url: `/api/v1/dates/${wedding.id}`, payload: { kind: "birthday" } });
    expect(change.statusCode).toBe(409);
  });

  it("answers 404 for unknown or malformed ids", async () => {
    const owner = await ctx.signUpOwner();
    for (const id of [UNKNOWN_ID, "not-a-uuid"]) {
      expect((await owner.inject({ url: `/api/v1/people/${id}/dates` })).statusCode).toBe(404);
      expect((await postDate(owner, id, { kind: "birthday", month: 1, day: 1 })).statusCode).toBe(404);
      expect((await owner.inject({ method: "PATCH", url: `/api/v1/dates/${id}`, payload: { notes: "x" } })).statusCode).toBe(404);
      expect((await owner.inject({ method: "DELETE", url: `/api/v1/dates/${id}` })).statusCode).toBe(404);
    }
  });

  it("lists upcoming dates within the window, soonest first, without people in the trash", async () => {
    const owner = await ctx.signUpOwner();
    const ana = await addPerson("Ana Example");
    const bruno = await addPerson("Bruno Example");
    const trashed = await addPerson("Trashed Example");
    const at = (days: number) => parseDate(addDays(today(), days));
    await postDate(owner, ana, { kind: "birthday", month: at(10).month, day: at(10).day });
    await postDate(owner, bruno, { kind: "custom", label: "Graduation", month: at(0).month, day: at(0).day, year: at(0).year - 4 });
    await postDate(owner, bruno, { kind: "anniversary", month: at(40).month, day: at(40).day });
    await postDate(owner, trashed, { kind: "birthday", month: at(1).month, day: at(1).day });
    await ctx.db.update(people).set({ deletedAt: new Date() }).where(eq(people.id, trashed));

    const res = await owner.inject({ url: "/api/v1/dates/upcoming?days=30" });
    expect(res.statusCode).toBe(200);
    expect(res.json().items).toEqual([
      expect.objectContaining({ kind: "custom", label: "Graduation", daysUntil: 0, years: 4, date: today(), person: { id: bruno, displayName: "Bruno Example" } }),
      expect.objectContaining({ kind: "birthday", daysUntil: 10, years: null, person: { id: ana, displayName: "Ana Example" } }),
    ]);
    expect((await owner.inject({ url: "/api/v1/dates/upcoming?days=45" })).json().total).toBe(3);
    expect((await owner.inject({ url: "/api/v1/dates/upcoming?days=0" })).statusCode).toBe(400);
  });

  it("hides the dates of a person in the trash", async () => {
    const owner = await ctx.signUpOwner();
    const ana = await addPerson("Ana Example");
    const date = (await postDate(owner, ana, { kind: "birthday", month: 1, day: 2 })).json();
    await ctx.db.update(people).set({ deletedAt: new Date() }).where(eq(people.id, ana));
    expect((await owner.inject({ url: `/api/v1/people/${ana}/dates` })).statusCode).toBe(404);
    expect((await postDate(owner, ana, { kind: "memorial", month: 1, day: 2 })).statusCode).toBe(404);
    expect((await owner.inject({ method: "PATCH", url: `/api/v1/dates/${date.id}`, payload: { notes: "x" } })).statusCode).toBe(404);
    expect((await owner.inject({ method: "DELETE", url: `/api/v1/dates/${date.id}` })).statusCode).toBe(404);
    expect((await owner.inject({ url: "/api/v1/calendar?month=2030-01" })).json().items).toEqual([]);
  });
});

describe("calendar", () => {
  it("lists the month's date occurrences and reminders by day", async () => {
    const owner = await ctx.signUpOwner();
    const ana = await addPerson("Ana Example");
    const bruno = await addPerson("Bruno Example", true);
    await postDate(owner, ana, { kind: "birthday", month: 2, day: 29, year: 2000 });
    await postDate(owner, ana, { kind: "custom", label: "Moved in", month: 2, day: 3, year: 2027, recurring: false });
    await postDate(owner, ana, { kind: "anniversary", month: 3, day: 1 });
    await ctx.db.insert(reminders).values([
      { title: "Call the bank", dueOn: "2027-02-10" },
      { title: "Hidden", dueOn: "2027-02-11", personId: bruno },
      { title: "Done", dueOn: "2027-02-01", doneAt: new Date(), personId: ana },
    ]);

    const res = await owner.inject({ url: "/api/v1/calendar?month=2027-02" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.month).toBe("2027-02");
    expect(body.today).toBe(today());
    expect(body.items.map((i: { date: string; type: string }) => `${i.date} ${i.type}`)).toEqual([
      "2027-02-01 reminder",
      "2027-02-03 date",
      "2027-02-10 reminder",
      "2027-02-28 date",
    ]);
    expect(body.items[0]).toMatchObject({ title: "Done", done: true, person: { id: ana, displayName: "Ana Example" } });
    expect(body.items[3]).toMatchObject({ kind: "birthday", years: 27, person: { id: ana } });

    expect((await owner.inject({ url: "/api/v1/calendar?month=2028-02" })).json().items).toEqual([
      expect.objectContaining({ date: "2028-02-29", years: 28 }),
    ]);
    expect((await owner.inject({ url: "/api/v1/calendar" })).json().month).toBe(today().slice(0, 7));
    expect((await owner.inject({ url: "/api/v1/calendar?month=2027-13" })).statusCode).toBe(400);
  });

  it("projects open recurring reminders onto their later occurrences, never before the due date", async () => {
    const owner = await ctx.signUpOwner();
    await ctx.db.insert(reminders).values([
      { title: "Weekly", dueOn: "2027-03-30", recurrence: "weekly", anchorDay: 30 },
      { title: "Monthly", dueOn: "2027-01-31", recurrence: "monthly", anchorDay: 31 },
      { title: "Yearly", dueOn: "2027-04-15", recurrence: "yearly", anchorDay: 15 },
      { title: "Once", dueOn: "2027-03-02" },
      { title: "Done", dueOn: "2027-03-03", recurrence: "monthly", anchorDay: 3, doneAt: new Date() },
    ]);
    const month = async (m: string) =>
      (await owner.inject({ url: `/api/v1/calendar?month=${m}` }))
        .json()
        .items.map((i: { date: string; title: string; projected: boolean }) => `${i.date} ${i.title}${i.projected ? " *" : ""}`);

    // April has 30 days: the monthly reminder on the 31st falls on the 30th.
    expect(await month("2027-04")).toEqual([
      "2027-04-06 Weekly *",
      "2027-04-13 Weekly *",
      "2027-04-15 Yearly",
      "2027-04-20 Weekly *",
      "2027-04-27 Weekly *",
      "2027-04-30 Monthly *",
    ]);
    expect(await month("2027-03")).toEqual(["2027-03-02 Once", "2027-03-03 Done", "2027-03-30 Weekly", "2027-03-31 Monthly *"]);
    expect(await month("2028-04")).toEqual(expect.arrayContaining(["2028-04-15 Yearly *", "2028-04-30 Monthly *"]));
    // Done and one-off reminders are never projected; the yearly one skips May.
    expect(await month("2027-05")).toEqual([
      "2027-05-04 Weekly *",
      "2027-05-11 Weekly *",
      "2027-05-18 Weekly *",
      "2027-05-25 Weekly *",
      "2027-05-31 Monthly *",
    ]);
    // Nothing before the current due date.
    expect(await month("2027-01")).toEqual(["2027-01-31 Monthly"]);
    expect(await month("2026-12")).toEqual([]);
  });
});
