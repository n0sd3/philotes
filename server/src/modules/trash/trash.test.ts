import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  groups,
  importantDates,
  journalEntries,
  journalEntryPeople,
  notifications,
  people,
  personContactPoints,
  personFields,
  personGroups,
  relationships,
  relationshipTypes,
  reminders,
} from "../../db/schema.js";
import { runJobsOnce } from "../../scheduler/index.js";
import { trashPurgeJob } from "../../scheduler/trashPurge.js";
import { useTestApp } from "../../test/helpers.js";
import { retentionCutoff } from "./service.js";

const ctx = useTestApp();
const UNKNOWN_ID = "01900000-0000-7000-8000-000000000000";
const DAY_MS = 86_400_000;
const daysAgo = (n: number, from = new Date()) => new Date(from.getTime() - n * DAY_MS);

async function addPerson(displayName: string, values: Partial<typeof people.$inferInsert> = {}): Promise<string> {
  const [row] = await ctx.db.insert(people).values({ displayName, ...values }).returning({ id: people.id });
  return row!.id;
}

async function addEntry(title: string, values: Partial<typeof journalEntries.$inferInsert> = {}): Promise<string> {
  const [row] = await ctx.db
    .insert(journalEntries)
    .values({ title, happenedOn: "2026-01-02", ...values })
    .returning({ id: journalEntries.id });
  return row!.id;
}

describe("trash", () => {
  it("requires a session", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/trash" });
    expect(res.statusCode).toBe(401);
  });

  it("lists only trashed people and entries with the purge date, newest deletion first", async () => {
    const owner = await ctx.signUpOwner();
    const deletedAt = daysAgo(2);
    const gone = await addPerson("Ana Example", { deletedAt });
    await addPerson("Active Person");
    const merged = await addPerson("Merged Person", { deletedAt: daysAgo(1), mergedIntoId: await addPerson("Survivor") });
    const entry = await addEntry("", { body: "Coffee   with\nAna", deletedAt: daysAgo(3) });
    await addEntry("Visible entry");

    const body = (await owner.inject({ url: "/api/v1/trash" })).json();
    expect(body.total).toBe(3);
    expect(body.items.map((i: { id: string }) => i.id)).toEqual([merged, gone, entry]);
    expect(body.items[1]).toMatchObject({ kind: "person", title: "Ana Example", merged: false, deletedAt: deletedAt.toISOString() });
    expect(body.items[1].purgeAt).toBe(new Date(deletedAt.getTime() + 30 * DAY_MS).toISOString());
    expect(body.items[0]).toMatchObject({ kind: "person", merged: true });
    expect(body.items[2]).toMatchObject({ kind: "journal", title: "Coffee with Ana", happenedOn: "2026-01-02" });
  });

  it("restores a person and an entry, and answers 404 when they are not in the trash", async () => {
    const owner = await ctx.signUpOwner();
    const person = await addPerson("Ana Example", { deletedAt: new Date() });
    const entry = await addEntry("Note", { deletedAt: new Date() });

    expect((await owner.inject({ method: "POST", url: `/api/v1/trash/people/${person}/restore` })).statusCode).toBe(204);
    expect((await owner.inject({ method: "POST", url: `/api/v1/trash/journal/${entry}/restore` })).statusCode).toBe(204);
    expect((await owner.inject({ url: `/api/v1/people/${person}` })).statusCode).toBe(200);
    expect((await owner.inject({ url: "/api/v1/trash" })).json().total).toBe(0);

    for (const url of [
      `/api/v1/trash/people/${person}/restore`,
      `/api/v1/trash/journal/${entry}/restore`,
      `/api/v1/trash/people/${UNKNOWN_ID}/restore`,
      `/api/v1/trash/journal/not-an-id/restore`,
    ]) {
      expect((await owner.inject({ method: "POST", url })).statusCode, url).toBe(404);
    }
  });

  it("refuses to restore a merged person but deletes it for good", async () => {
    const owner = await ctx.signUpOwner();
    const survivor = await addPerson("Survivor");
    const loser = await addPerson("Loser", { deletedAt: new Date(), mergedIntoId: survivor });

    const res = await owner.inject({ method: "POST", url: `/api/v1/trash/people/${loser}/restore` });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("PERSON_MERGED");
    expect((await ctx.db.select().from(people).where(eq(people.id, loser)))[0]?.deletedAt).not.toBeNull();

    expect((await owner.inject({ method: "DELETE", url: `/api/v1/trash/people/${loser}` })).statusCode).toBe(204);
    expect(await ctx.db.select().from(people).where(eq(people.id, loser))).toHaveLength(0);
  });

  it("deleting the survivor of a merge for good takes the merged leftovers with it, through a chain too", async () => {
    const owner = await ctx.signUpOwner();
    const survivor = await addPerson("Survivor", { deletedAt: new Date() });
    const merged = await addPerson("Merged", { deletedAt: daysAgo(1), mergedIntoId: survivor });
    const mergedEarlier = await addPerson("Merged earlier", { deletedAt: daysAgo(2), mergedIntoId: merged });

    expect((await owner.inject({ method: "DELETE", url: `/api/v1/trash/people/${survivor}` })).statusCode).toBe(204);
    // Otherwise the leftovers would lose merged_into_id and become restorable as if they were real contacts.
    expect(await ctx.db.$count(people)).toBe(0);
    for (const id of [merged, mergedEarlier]) {
      expect((await owner.inject({ method: "POST", url: `/api/v1/trash/people/${id}/restore` })).statusCode).toBe(404);
    }
  });

  it("deleting a person for good removes what belongs to them, keeps entries and reminders", async () => {
    const owner = await ctx.signUpOwner();
    const ana = await addPerson("Ana Example", { deletedAt: new Date() });
    const bob = await addPerson("Bob Example");
    const [friend] = await ctx.db.select().from(relationshipTypes).where(eq(relationshipTypes.key, "friend"));
    const [group] = await ctx.db.insert(groups).values({ name: "Family" }).returning();
    await ctx.db.insert(personContactPoints).values({ personId: ana, kind: "email", value: "ana@example.com" });
    await ctx.db.insert(personFields).values({ personId: ana, label: "Pet", value: "Cat" });
    await ctx.db.insert(personGroups).values({ personId: ana, groupId: group!.id });
    await ctx.db.insert(relationships).values([
      { fromPersonId: ana, toPersonId: bob, typeId: friend!.id },
      { fromPersonId: bob, toPersonId: ana, typeId: friend!.id },
    ]);
    await ctx.db.insert(importantDates).values({ personId: ana, kind: "birthday", month: 3, day: 14 });
    await ctx.db.insert(notifications).values({ kind: "keep_in_touch", title: "x", dueOn: "2026-01-01", occurrenceKey: "k1", personId: ana });
    const entry = await addEntry("Lunch");
    await ctx.db.insert(journalEntryPeople).values([
      { entryId: entry, personId: ana },
      { entryId: entry, personId: bob },
    ]);
    const [reminder] = await ctx.db.insert(reminders).values({ title: "Call", dueOn: "2026-02-01", personId: ana }).returning();

    expect((await owner.inject({ method: "DELETE", url: `/api/v1/trash/people/${ana}` })).statusCode).toBe(204);

    expect(await ctx.db.select().from(people).where(eq(people.id, ana))).toHaveLength(0);
    expect(await ctx.db.select().from(personContactPoints)).toHaveLength(0);
    expect(await ctx.db.select().from(personFields)).toHaveLength(0);
    expect(await ctx.db.select().from(personGroups)).toHaveLength(0);
    expect(await ctx.db.select().from(relationships)).toHaveLength(0);
    expect(await ctx.db.select().from(importantDates)).toHaveLength(0);
    expect(await ctx.db.select().from(notifications)).toHaveLength(0);
    expect((await ctx.db.select().from(journalEntryPeople)).map((l) => l.personId)).toEqual([bob]);
    expect(await ctx.db.select().from(journalEntries).where(eq(journalEntries.id, entry))).toHaveLength(1);
    expect((await ctx.db.select().from(reminders).where(eq(reminders.id, reminder!.id)))[0]?.personId).toBeNull();
    expect(await ctx.db.select().from(groups)).toHaveLength(1);
    expect(await ctx.db.select().from(people).where(eq(people.id, bob))).toHaveLength(1);
  });

  it("deletes forever only what is in the trash", async () => {
    const owner = await ctx.signUpOwner();
    const active = await addPerson("Active Person");
    const entry = await addEntry("Visible");
    for (const url of [`/api/v1/trash/people/${active}`, `/api/v1/trash/journal/${entry}`, `/api/v1/trash/people/${UNKNOWN_ID}`]) {
      expect((await owner.inject({ method: "DELETE", url })).statusCode, url).toBe(404);
    }
    const trashed = await addEntry("Gone", { deletedAt: new Date() });
    expect((await owner.inject({ method: "DELETE", url: `/api/v1/trash/journal/${trashed}` })).statusCode).toBe(204);
    expect(await ctx.db.select().from(journalEntries)).toHaveLength(1);
    expect(await ctx.db.select().from(people)).toHaveLength(1);
  });

  it("empties the trash without touching active data", async () => {
    const owner = await ctx.signUpOwner();
    await addPerson("Gone One", { deletedAt: new Date() });
    await addPerson("Gone Two", { deletedAt: daysAgo(40) });
    await addEntry("Gone", { deletedAt: new Date() });
    await addPerson("Active Person");
    await addEntry("Visible");

    expect((await owner.inject({ method: "DELETE", url: "/api/v1/trash" })).statusCode).toBe(204);
    expect((await ctx.db.select().from(people)).map((p) => p.displayName)).toEqual(["Active Person"]);
    expect((await ctx.db.select().from(journalEntries)).map((e) => e.title)).toEqual(["Visible"]);
    expect((await owner.inject({ method: "DELETE", url: "/api/v1/trash" })).statusCode).toBe(204);
  });
});

describe("trashPurgeJob", () => {
  it("deletes what has been in the trash for more than 30 days, relative to the given now, and is idempotent", async () => {
    const now = new Date("2027-03-01T12:00:00Z");
    const old = await addPerson("Old", { deletedAt: daysAgo(31, now) });
    const edge = await addPerson("Exactly thirty", { deletedAt: retentionCutoff(now) });
    const recent = await addPerson("Recent", { deletedAt: daysAgo(29, now) });
    const oldEntry = await addEntry("Old entry", { deletedAt: daysAgo(45, now) });
    const recentEntry = await addEntry("Recent entry", { deletedAt: daysAgo(1, now) });
    await addPerson("Active Person");
    const deps = { db: ctx.db, tryExclusive: ctx.database.tryExclusive, log: ctx.app.log };
    const run = () => trashPurgeJob.run({ db: ctx.db, log: ctx.app.log, now });

    await run();
    const left = (await ctx.db.select().from(people)).map((p) => p.id);
    expect(left).toContain(edge);
    expect(left).toContain(recent);
    expect(left).not.toContain(old);
    expect(left).toHaveLength(3);
    const entries = (await ctx.db.select().from(journalEntries)).map((e) => e.id);
    expect(entries).toEqual([recentEntry]);
    expect(entries).not.toContain(oldEntry);

    await run();
    expect(await ctx.db.select().from(people)).toHaveLength(3);
    expect(await runJobsOnce(deps, [trashPurgeJob])).toBe(true);
  });
});
