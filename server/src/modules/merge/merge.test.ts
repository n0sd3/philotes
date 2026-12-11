import { eq, inArray } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import {
  importantDates,
  journalEntries,
  journalEntryPeople,
  notifications,
  people,
  personContactPoints,
  personFields,
  personGroups,
  groups,
  relationshipTypes,
  relationships,
  reminders,
} from "../../db/schema.js";
import { useTestApp } from "../../test/helpers.js";
import * as peopleService from "../people/service.js";

// Lets one test make the last step of the merge fail (the transaction must then undo everything).
vi.mock("../people/service.js", async (importOriginal) => {
  const original = await importOriginal<typeof peopleService>();
  return { ...original, refreshPersonSearchText: vi.fn(original.refreshPersonSearchText) };
});

const ctx = useTestApp();
const UNKNOWN_ID = "01900000-0000-7000-8000-000000000000";

async function addPerson(values: Partial<typeof people.$inferInsert> & { displayName: string }): Promise<string> {
  const [row] = await ctx.db.insert(people).values(values).returning({ id: people.id });
  return row!.id;
}

async function typeId(key: string): Promise<string> {
  const [row] = await ctx.db.select({ id: relationshipTypes.id }).from(relationshipTypes).where(eq(relationshipTypes.key, key));
  return row!.id;
}

// One owner per test: the account can only be created once per fresh app.
let session: { app: unknown; owner: Awaited<ReturnType<typeof ctx.signUpOwner>> } | undefined;
async function signedIn() {
  if (session?.app !== ctx.app) session = { app: ctx.app, owner: await ctx.signUpOwner() };
  return session.owner;
}

async function merge(winner: string, other: string, keep?: Record<string, string>) {
  const owner = await signedIn();
  return owner.inject({ method: "POST", url: `/api/v1/people/${winner}/merge`, payload: { otherId: other, keep } });
}

const contactsOf = async (personId: string) =>
  ctx.db.select().from(personContactPoints).where(eq(personContactPoints.personId, personId));

describe("merge: scalar fields", () => {
  it("fills empty fields, joins notes, ORs favourite and keeps the latest contact", async () => {
    const winner = await addPerson({
      displayName: "Ana Example",
      firstName: "Ana",
      notes: "Likes tea",
      keepInTouchDays: 90,
      lastContactAt: new Date("2026-01-10T12:00:00Z"),
    });
    const other = await addPerson({
      displayName: "Ana E.",
      firstName: "Anna",
      pronouns: "she/her",
      howWeMet: "College",
      notes: "Allergic to nuts",
      favorite: true,
      keepInTouchDays: 30,
      lastContactAt: new Date("2026-03-05T12:00:00Z"),
    });
    const res = await merge(winner, other);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id: winner,
      displayName: "Ana Example",
      firstName: "Ana",
      pronouns: "she/her",
      howWeMet: "College",
      notes: "Likes tea\n\nAllergic to nuts",
      favorite: true,
      keepInTouchDays: 90,
      lastContactAt: "2026-03-05T12:00:00.000Z",
    });
  });

  it("takes the other's value for fields chosen in `keep`, and the winner's keep-in-touch when empty", async () => {
    const winner = await addPerson({ displayName: "Ana Example", firstName: "Ana", lastName: "Example" });
    const other = await addPerson({ displayName: "Anna Sample", firstName: "Anna", lastName: null, keepInTouchDays: 14 });
    const res = await merge(winner, other, { firstName: "other", lastName: "other", displayName: "other" });
    expect(res.json()).toMatchObject({
      displayName: "Anna Sample",
      firstName: "Anna",
      lastName: "Example", // the other has none: the winner's survives
      keepInTouchDays: 14, // empty on the winner
    });
  });

  it("refuses a merge whose result would not fit the person limits, changing nothing", async () => {
    const winner = await addPerson({ displayName: "A", notes: "a".repeat(15000) });
    const other = await addPerson({ displayName: "B", notes: "b".repeat(10000) });
    const tooLong = await merge(winner, other);
    expect(tooLong.statusCode).toBe(400);
    expect(tooLong.json().error.details.issues[0].path).toBe("notes");

    await ctx.db.update(people).set({ notes: null }).where(inArray(people.id, [winner, other]));
    const field = (personId: string, i: number) => ({ personId, label: `Field ${personId === winner ? "w" : "o"}${i}`, value: "x" });
    await ctx.db.insert(personFields).values([...Array.from({ length: 60 }, (_, i) => field(winner, i)), ...Array.from({ length: 60 }, (_, i) => field(other, i))]);
    const tooMany = await merge(winner, other);
    expect(tooMany.statusCode).toBe(400);
    expect(tooMany.json().error.details.issues[0].path).toBe("fields");
    // Rolled back: both people are still live and each keeps their own fields.
    expect(await ctx.db.$count(personFields, eq(personFields.personId, other))).toBe(60);
    const [otherRow] = await ctx.db.select().from(people).where(eq(people.id, other));
    expect(otherRow).toMatchObject({ deletedAt: null, mergedIntoId: null });
  });

  it("keeps one copy when both notes are the same", async () => {
    const winner = await addPerson({ displayName: "A", notes: "Same" });
    const other = await addPerson({ displayName: "B", notes: "Same" });
    expect((await merge(winner, other)).json().notes).toBe("Same");
  });

  it("sends the other person to the trash with merged_into_id and refreshes the search text", async () => {
    const winner = await addPerson({ displayName: "Ana Example" });
    const other = await addPerson({ displayName: "Anna Sample", nickname: "Aninha" });
    await ctx.db.insert(personContactPoints).values({ personId: other, kind: "email", value: "anna@example.com" });
    await merge(winner, other);
    const [row] = await ctx.db.select().from(people).where(eq(people.id, other));
    expect(row).toMatchObject({ mergedIntoId: winner });
    expect(row!.deletedAt).not.toBeNull();
    const [survivor] = await ctx.db.select().from(people).where(eq(people.id, winner));
    expect(survivor!.searchText).toContain("anna@example.com");
    expect(survivor!.deletedAt).toBeNull();
  });
});

describe("merge: rejections", () => {
  it("rejects a person merged with themself", async () => {
    const id = await addPerson({ displayName: "Ana Example" });
    const res = await merge(id, id);
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatchObject({ code: "VALIDATION_ERROR", details: { issues: [{ path: "otherId" }] } });
    const [row] = await ctx.db.select().from(people).where(eq(people.id, id));
    expect(row!.deletedAt).toBeNull();
  });

  it("answers 404 for unknown people and people in the trash, changing nothing", async () => {
    const winner = await addPerson({ displayName: "Ana Example" });
    const trashed = await addPerson({ displayName: "Gone", deletedAt: new Date() });
    await ctx.db.insert(personContactPoints).values({ personId: trashed, kind: "email", value: "gone@example.com" });
    expect((await merge(winner, UNKNOWN_ID)).statusCode).toBe(404);
    expect((await merge(UNKNOWN_ID, winner)).statusCode).toBe(404);
    expect((await merge(winner, trashed)).statusCode).toBe(404);
    expect((await merge(trashed, winner)).statusCode).toBe(404);
    expect((await ctx.db.select().from(people).where(eq(people.id, winner)))[0]!.deletedAt).toBeNull();
    expect(await contactsOf(winner)).toHaveLength(0);
  });

  it("rejects a malformed otherId and a malformed id in the URL", async () => {
    const winner = await addPerson({ displayName: "Ana Example" });
    const owner = await signedIn();
    const bad = await owner.inject({ method: "POST", url: `/api/v1/people/${winner}/merge`, payload: { otherId: "nope" } });
    expect(bad.statusCode).toBe(400);
    const badUrl = await owner.inject({ method: "POST", url: "/api/v1/people/nope/merge", payload: { otherId: winner } });
    expect(badUrl.statusCode).toBe(404);
    const badKeep = await owner.inject({
      method: "POST",
      url: `/api/v1/people/${winner}/merge`,
      payload: { otherId: UNKNOWN_ID, keep: { notes: "other" } },
    });
    expect(badKeep.statusCode).toBe(400);
  });
});

describe("merge: contact points and custom fields", () => {
  it("skips duplicates, keeps one primary per kind and appends the rest", async () => {
    const winner = await addPerson({ displayName: "Ana Example" });
    const other = await addPerson({ displayName: "Anna Sample" });
    await ctx.db.insert(personContactPoints).values([
      { personId: winner, kind: "email", value: "ana@example.com", isPrimary: true, position: 0 },
      { personId: winner, kind: "phone", value: "+1 555 0100 111", position: 1 },
      { personId: other, kind: "email", value: " ANA@example.com ", isPrimary: true },
      { personId: other, kind: "email", value: "anna@example.com", isPrimary: true, position: 1 },
      { personId: other, kind: "phone", value: "1-555-0100-111", position: 2 },
      { personId: other, kind: "phone", value: "+1 555 0100 222", isPrimary: true, position: 3 },
      { personId: other, kind: "url", value: "https://example.com/anna", position: 4 },
    ]);
    await merge(winner, other);
    const points = (await contactsOf(winner)).sort((x, y) => x.position - y.position);
    expect(points.map((p) => [p.kind, p.value.trim().toLowerCase(), p.isPrimary])).toEqual([
      ["email", "ana@example.com", true],
      ["phone", "+1 555 0100 111", false],
      ["email", "anna@example.com", false], // the winner already has a primary e-mail
      ["phone", "+1 555 0100 222", true], // the winner had no primary phone
      ["url", "https://example.com/anna", false],
    ]);
    expect(new Set(points.map((p) => p.position)).size).toBe(points.length);
  });

  it("keeps the other's primary choice when its duplicate on the winner was not primary", async () => {
    const winner = await addPerson({ displayName: "Ana Example" });
    const other = await addPerson({ displayName: "Anna Sample" });
    await ctx.db.insert(personContactPoints).values([
      { personId: winner, kind: "email", value: "ana@example.com" },
      { personId: other, kind: "email", value: "ana@example.com", isPrimary: true },
    ]);
    await merge(winner, other);
    const points = await contactsOf(winner);
    expect(points).toHaveLength(1);
    expect(points[0]!.isPrimary).toBe(true);
  });

  it("moves custom fields, skipping an exact duplicate", async () => {
    const winner = await addPerson({ displayName: "Ana Example" });
    const other = await addPerson({ displayName: "Anna Sample" });
    await ctx.db.insert(personFields).values([
      { personId: winner, label: "Company", value: "Acme" },
      { personId: other, label: "company", value: "ACME" },
      { personId: other, label: "Hobby", value: "Chess" },
    ]);
    await merge(winner, other);
    const fields = await ctx.db.select().from(personFields).where(eq(personFields.personId, winner));
    expect(fields.map((f) => `${f.label}=${f.value}`).sort()).toEqual(["Company=Acme", "Hobby=Chess"]);
  });
});

describe("merge: groups and journal links", () => {
  it("unites group memberships without duplicates", async () => {
    const winner = await addPerson({ displayName: "Ana Example" });
    const other = await addPerson({ displayName: "Anna Sample" });
    const [family, work] = await ctx.db.insert(groups).values([{ name: "Family" }, { name: "Work" }]).returning({ id: groups.id });
    await ctx.db.insert(personGroups).values([
      { personId: winner, groupId: family!.id },
      { personId: other, groupId: family!.id },
      { personId: other, groupId: work!.id },
    ]);
    await merge(winner, other);
    const links = await ctx.db.select().from(personGroups).where(inArray(personGroups.personId, [winner, other]));
    expect(links.map((l) => [l.personId, l.groupId]).sort()).toEqual(
      [[winner, family!.id], [winner, work!.id]].sort(),
    );
  });

  it("links the survivor to the other's journal entries, once per entry", async () => {
    const winner = await addPerson({ displayName: "Ana Example" });
    const other = await addPerson({ displayName: "Anna Sample" });
    const [both, onlyOther] = await ctx.db
      .insert(journalEntries)
      .values([{ happenedOn: "2026-02-01", title: "Both" }, { happenedOn: "2026-02-02", title: "Only other" }])
      .returning({ id: journalEntries.id });
    await ctx.db.insert(journalEntryPeople).values([
      { entryId: both!.id, personId: winner },
      { entryId: both!.id, personId: other },
      { entryId: onlyOther!.id, personId: other },
    ]);
    await merge(winner, other);
    const links = await ctx.db.select().from(journalEntryPeople);
    expect(links.map((l) => [l.entryId, l.personId]).sort()).toEqual(
      [[both!.id, winner], [onlyOther!.id, winner]].sort(),
    );
  });
});

describe("merge: relationships", () => {
  it("re-points edges and drops self, duplicate and mirrored-duplicate edges", async () => {
    const winner = await addPerson({ displayName: "Ana Example" });
    const other = await addPerson({ displayName: "Anna Sample" });
    const [c, d, e, f] = await Promise.all(["Carla", "Dora", "Elisa", "Fabio"].map((displayName) => addPerson({ displayName })));
    const friend = await typeId("friend");
    const parent = await typeId("parent");
    const child = await typeId("child");
    await ctx.db.insert(relationships).values([
      { fromPersonId: other, toPersonId: c, typeId: friend, notes: "moved" }, // moved
      { fromPersonId: f, toPersonId: other, typeId: parent }, // moved, incoming
      { fromPersonId: winner, toPersonId: d, typeId: friend }, // exists on the winner...
      { fromPersonId: other, toPersonId: d, typeId: friend }, // ...duplicate: dropped
      { fromPersonId: d, toPersonId: other, typeId: friend }, // mirror of a symmetric edge: dropped
      { fromPersonId: winner, toPersonId: other, typeId: friend }, // would be a self edge: dropped
      { fromPersonId: winner, toPersonId: e, typeId: parent }, // e is the winner's parent...
      { fromPersonId: e, toPersonId: other, typeId: child }, // ...same fact seen from e: dropped
    ]);
    expect((await merge(winner, other)).statusCode).toBe(200);
    const edges = (await ctx.db.select().from(relationships)).filter((r) => ![r.fromPersonId, r.toPersonId].includes(other));
    expect(edges.map((r) => [r.fromPersonId, r.toPersonId, r.typeId].join()).sort()).toEqual(
      [
        [winner, c, friend],
        [f, winner, parent],
        [winner, d, friend],
        [winner, e, parent],
      ]
        .map((x) => x.join())
        .sort(),
    );
    expect(edges.find((r) => r.toPersonId === c)!.notes).toBe("moved");
  });
});

describe("merge: dates, reminders and notifications", () => {
  it("keeps the winner's birthday, drops the other's, and moves the remaining dates", async () => {
    const winner = await addPerson({ displayName: "Ana Example" });
    const other = await addPerson({ displayName: "Anna Sample" });
    const [, dropped] = await ctx.db
      .insert(importantDates)
      .values([
        { personId: winner, kind: "birthday", month: 5, day: 1, year: 1990 },
        { personId: other, kind: "birthday", month: 5, day: 2 },
        { personId: other, kind: "anniversary", month: 6, day: 3 },
        { personId: other, kind: "custom", label: "Name day", month: 7, day: 4 },
        { personId: winner, kind: "custom", label: "name day", month: 7, day: 4 },
      ])
      .returning({ id: importantDates.id });
    await ctx.db.insert(notifications).values([
      { kind: "date", title: "date_birthday", personId: other, dueOn: "2026-05-02", occurrenceKey: `date:${dropped!.id}:2026-05-02` },
      { kind: "keep_in_touch", title: "keep_in_touch", personId: other, dueOn: "2026-05-02", occurrenceKey: `keep_in_touch:${other}:x` },
    ]);
    await merge(winner, other);
    const dates = await ctx.db.select().from(importantDates).where(eq(importantDates.personId, winner));
    expect(dates.map((d) => `${d.kind}:${d.month}-${d.day}`).sort()).toEqual([
      "anniversary:6-3",
      "birthday:5-1",
      "custom:7-4",
    ]);
    // The dropped birthday's notification goes with it; the other one follows the person.
    const rest = await ctx.db.select().from(notifications);
    expect(rest.map((n) => [n.kind, n.personId])).toEqual([["keep_in_touch", winner]]);
  });

  it("moves the other's birthday when the winner has none", async () => {
    const winner = await addPerson({ displayName: "Ana Example" });
    const other = await addPerson({ displayName: "Anna Sample" });
    await ctx.db.insert(importantDates).values({ personId: other, kind: "birthday", month: 5, day: 2 });
    await merge(winner, other);
    const dates = await ctx.db.select().from(importantDates);
    expect(dates).toHaveLength(1);
    expect(dates[0]).toMatchObject({ personId: winner, kind: "birthday", month: 5, day: 2 });
  });

  it("moves reminders", async () => {
    const winner = await addPerson({ displayName: "Ana Example" });
    const other = await addPerson({ displayName: "Anna Sample" });
    await ctx.db.insert(reminders).values({ personId: other, title: "Call", dueOn: "2026-09-01" });
    await merge(winner, other);
    expect((await ctx.db.select().from(reminders))[0]!.personId).toBe(winner);
  });
});

describe("merge: atomicity", () => {
  it("rolls everything back when a late step fails", async () => {
    const winner = await addPerson({ displayName: "Ana Example", notes: "Mine" });
    const other = await addPerson({ displayName: "Anna Sample", notes: "Theirs", favorite: true });
    const friend = await typeId("friend");
    const third = await addPerson({ displayName: "Carla" });
    await ctx.db.insert(personContactPoints).values({ personId: other, kind: "email", value: "anna@example.com" });
    await ctx.db.insert(personFields).values({ personId: other, label: "Hobby", value: "Chess" });
    await ctx.db.insert(relationships).values({ fromPersonId: other, toPersonId: third, typeId: friend });
    await ctx.db.insert(importantDates).values({ personId: other, kind: "birthday", month: 5, day: 2 });
    await ctx.db.insert(reminders).values({ personId: other, title: "Call", dueOn: "2026-09-01" });

    vi.mocked(peopleService.refreshPersonSearchText).mockRejectedValueOnce(new Error("boom"));
    const res = await merge(winner, other);
    expect(res.statusCode).toBe(500);

    const [w] = await ctx.db.select().from(people).where(eq(people.id, winner));
    const [o] = await ctx.db.select().from(people).where(eq(people.id, other));
    expect(w).toMatchObject({ notes: "Mine", favorite: false });
    expect(o).toMatchObject({ deletedAt: null, mergedIntoId: null });
    expect((await contactsOf(other)).length).toBe(1);
    expect(await contactsOf(winner)).toHaveLength(0);
    expect((await ctx.db.select().from(personFields))[0]!.personId).toBe(other);
    expect((await ctx.db.select().from(relationships))[0]!.fromPersonId).toBe(other);
    expect((await ctx.db.select().from(importantDates))[0]!.personId).toBe(other);
    expect((await ctx.db.select().from(reminders))[0]!.personId).toBe(other);
  });
});
