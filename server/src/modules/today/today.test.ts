import { describe, expect, it } from "vitest";
import { importantDates, people, reminders } from "../../db/schema.js";
import { useTestApp } from "../../test/helpers.js";
import { addDays, parseDate, todayIn } from "../dates/occurrence.js";

const ctx = useTestApp();
const today = () => todayIn("UTC", new Date());
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

async function addPerson(displayName: string, extra: Partial<typeof people.$inferInsert> = {}): Promise<string> {
  const [row] = await ctx.db.insert(people).values({ displayName, ...extra }).returning({ id: people.id });
  return row!.id;
}

async function addBirthday(personId: string, inDays: number): Promise<void> {
  const { month, day } = parseDate(addDays(today(), inDays));
  await ctx.db.insert(importantDates).values({ personId, kind: "birthday", month, day });
}

describe("today", () => {
  it("requires a session", async () => {
    await ctx.signUpOwner();
    expect((await ctx.app.inject({ url: "/api/v1/today" })).statusCode).toBe(401);
  });

  it("answers an empty instance with empty blocks", async () => {
    const owner = await ctx.signUpOwner();
    const res = await owner.inject({ url: "/api/v1/today" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      today: today(),
      peopleTotal: 0,
      upcomingDates: [],
      reminders: [],
      keepInTouch: [],
      recentJournal: [],
    });
  });

  it("lists dates in the next 14 days only", async () => {
    const owner = await ctx.signUpOwner();
    const ana = await addPerson("Ana Example");
    const ben = await addPerson("Ben Example");
    await addBirthday(ana, 3);
    await addBirthday(ben, 20);
    const body = (await owner.inject({ url: "/api/v1/today" })).json();
    expect(body.upcomingDates).toHaveLength(1);
    expect(body.upcomingDates[0]).toMatchObject({ person: { id: ana }, daysUntil: 3 });
    expect(body.peopleTotal).toBe(2);
  });

  it("lists open reminders that are overdue or due within 7 days", async () => {
    const owner = await ctx.signUpOwner();
    await ctx.db.insert(reminders).values([
      { title: "Overdue", dueOn: addDays(today(), -3) },
      { title: "Soon", dueOn: addDays(today(), 7) },
      { title: "Later", dueOn: addDays(today(), 8) },
      { title: "Done", dueOn: addDays(today(), 1), doneAt: new Date() },
    ]);
    const body = (await owner.inject({ url: "/api/v1/today" })).json();
    expect(body.reminders.map((r: { title: string }) => r.title)).toEqual(["Overdue", "Soon"]);
    expect(body.reminders[0].overdue).toBe(true);
  });

  it("lists overdue keep-in-touch people, most overdue first, at most 10", async () => {
    const owner = await ctx.signUpOwner();
    await addPerson("Fresh", { keepInTouchDays: 30, lastContactAt: daysAgo(5) });
    await addPerson("No interval", { lastContactAt: daysAgo(500) });
    await addPerson("Late", { keepInTouchDays: 30, lastContactAt: daysAgo(40) });
    await addPerson("Later", { keepInTouchDays: 30, lastContactAt: daysAgo(90) });
    const body = (await owner.inject({ url: "/api/v1/today" })).json();
    expect(body.keepInTouch.map((p: { displayName: string }) => p.displayName)).toEqual(["Later", "Late"]);
    expect(body.keepInTouch[1].daysOverdue).toBe(10);

    for (let i = 0; i < 12; i++) await addPerson(`Person ${i}`, { keepInTouchDays: 7, lastContactAt: daysAgo(100 + i) });
    const capped = (await owner.inject({ url: "/api/v1/today" })).json();
    expect(capped.keepInTouch).toHaveLength(10);
    expect(capped.keepInTouch[0].displayName).toBe("Person 11");
  });

  it("counts a never-contacted person from their creation date", async () => {
    const owner = await ctx.signUpOwner();
    await addPerson("Brand new", { keepInTouchDays: 30 });
    await addPerson("Old record", { keepInTouchDays: 30, createdAt: daysAgo(45) });
    const body = (await owner.inject({ url: "/api/v1/today" })).json();
    expect(body.keepInTouch.map((p: { displayName: string }) => p.displayName)).toEqual(["Old record"]);
  });

  it("returns the 5 most recent journal entries", async () => {
    const owner = await ctx.signUpOwner();
    for (let i = 1; i <= 6; i++) {
      const res = await owner.inject({
        method: "POST",
        url: "/api/v1/journal",
        payload: { happenedOn: addDays(today(), -i), title: `Entry ${i}` },
      });
      expect(res.statusCode).toBe(201);
    }
    const body = (await owner.inject({ url: "/api/v1/today" })).json();
    expect(body.recentJournal.map((e: { title: string }) => e.title)).toEqual(["Entry 1", "Entry 2", "Entry 3", "Entry 4", "Entry 5"]);
  });

  it("never shows people in the trash, nor their dates, reminders or count", async () => {
    const owner = await ctx.signUpOwner();
    const gone = await addPerson("Gone Example", { keepInTouchDays: 7, lastContactAt: daysAgo(100), deletedAt: new Date() });
    await addBirthday(gone, 2);
    await ctx.db.insert(reminders).values({ title: "Call Gone", dueOn: today(), personId: gone });
    const body = (await owner.inject({ url: "/api/v1/today" })).json();
    expect(body).toMatchObject({ peopleTotal: 0, upcomingDates: [], reminders: [], keepInTouch: [] });
  });
});
