import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { journalEntries, people } from "../../db/schema.js";
import { useTestApp } from "../../test/helpers.js";
import { listEntriesOfPerson, listRecentEntries } from "./service.js";

const ctx = useTestApp();
const UNKNOWN_ID = "01900000-0000-7000-8000-000000000000";

async function addPerson(displayName: string, deleted = false): Promise<string> {
  const [row] = await ctx.db
    .insert(people)
    .values({ displayName, deletedAt: deleted ? new Date() : null })
    .returning({ id: people.id });
  return row!.id;
}

async function lastContact(id: string): Promise<string | null> {
  const [row] = await ctx.db.select({ at: people.lastContactAt }).from(people).where(eq(people.id, id));
  return row!.at?.toISOString() ?? null;
}

type Owner = Awaited<ReturnType<typeof ctx.signUpOwner>>;
async function post(owner: Owner, payload: object) {
  return owner.inject({ method: "POST", url: "/api/v1/journal", payload });
}

describe("journal", () => {
  it("requires a session", async () => {
    await ctx.signUpOwner();
    expect((await ctx.app.inject({ url: "/api/v1/journal" })).statusCode).toBe(401);
  });

  it("creates, reads, updates and soft-deletes an entry", async () => {
    const owner = await ctx.signUpOwner();
    const ana = await addPerson("Ana Example");
    const created = await post(owner, { happenedOn: "2026-03-01", title: " Coffee ", body: "", personIds: [ana, ana] });
    expect(created.statusCode).toBe(201);
    const entry = created.json();
    expect(entry).toMatchObject({
      happenedOn: "2026-03-01",
      kind: "note",
      title: "Coffee",
      body: null,
      people: [{ id: ana, displayName: "Ana Example" }],
    });
    expect((await owner.inject({ url: `/api/v1/journal/${entry.id}` })).json().title).toBe("Coffee");

    const updated = await owner.inject({ method: "PATCH", url: `/api/v1/journal/${entry.id}`, payload: { body: "Long chat" } });
    expect(updated.json()).toMatchObject({ title: "Coffee", body: "Long chat", people: [{ id: ana }] });

    expect((await owner.inject({ method: "DELETE", url: `/api/v1/journal/${entry.id}` })).statusCode).toBe(204);
    for (const request of [
      { method: "GET", url: `/api/v1/journal/${entry.id}` },
      { method: "PATCH", url: `/api/v1/journal/${entry.id}`, payload: { title: "x" } },
      { method: "DELETE", url: `/api/v1/journal/${entry.id}` },
    ] as const) {
      expect((await owner.inject(request)).statusCode).toBe(404);
    }
    expect((await owner.inject({ url: "/api/v1/journal" })).json()).toEqual({ items: [], total: 0 });
    const [row] = await ctx.db.select().from(journalEntries).where(eq(journalEntries.id, entry.id));
    expect(row?.deletedAt).not.toBeNull();
  });

  it("answers 404 for unknown or malformed ids", async () => {
    const owner = await ctx.signUpOwner();
    for (const id of [UNKNOWN_ID, "not-a-uuid"]) {
      expect((await owner.inject({ url: `/api/v1/journal/${id}` })).statusCode).toBe(404);
    }
  });

  it("needs a title or a body", async () => {
    const owner = await ctx.signUpOwner();
    for (const payload of [{ happenedOn: "2026-03-01" }, { happenedOn: "2026-03-01", title: "  ", body: "" }, { title: "No date" }]) {
      const res = await post(owner, payload);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe("VALIDATION_ERROR");
    }
    expect((await post(owner, { happenedOn: "2026-03-01", kind: "visit", title: "x" })).statusCode).toBe(400);

    const id = (await post(owner, { happenedOn: "2026-03-01", title: "Only title" })).json().id;
    const clear = await owner.inject({ method: "PATCH", url: `/api/v1/journal/${id}`, payload: { title: "" } });
    expect(clear.statusCode).toBe(400);
    expect(clear.json().error.code).toBe("VALIDATION_ERROR");
    expect((await owner.inject({ url: `/api/v1/journal/${id}` })).json().title).toBe("Only title");
  });

  it("refuses dates more than one day in the future", async () => {
    const owner = await ctx.signUpOwner();
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    expect((await post(owner, { happenedOn: day(1), title: "Tomorrow" })).statusCode).toBe(201);
    const late = await post(owner, { happenedOn: day(2), title: "Too far" });
    expect(late.statusCode).toBe(400);
    expect(late.json().error.code).toBe("JOURNAL_DATE_IN_FUTURE");
    const id = (await post(owner, { happenedOn: day(0), title: "Today" })).json().id;
    const move = await owner.inject({ method: "PATCH", url: `/api/v1/journal/${id}`, payload: { happenedOn: day(5) } });
    expect(move.json().error.code).toBe("JOURNAL_DATE_IN_FUTURE");
  });

  it("requires linked people to exist and not be in the trash", async () => {
    const owner = await ctx.signUpOwner();
    const trashed = await addPerson("Gone Example", true);
    const ana = await addPerson("Ana Example");
    for (const personIds of [[UNKNOWN_ID], [trashed], [ana, trashed]]) {
      expect((await post(owner, { happenedOn: "2026-03-01", title: "x", personIds })).statusCode).toBe(404);
    }
    const id = (await post(owner, { happenedOn: "2026-03-01", title: "x", personIds: [ana] })).json().id;
    const res = await owner.inject({ method: "PATCH", url: `/api/v1/journal/${id}`, payload: { personIds: [trashed] } });
    expect(res.statusCode).toBe(404);
    expect((await owner.inject({ url: `/api/v1/journal/${id}` })).json().people).toHaveLength(1);
    expect(await ctx.db.$count(journalEntries)).toBe(1);
  });

  it("replaces the linked people only when personIds is sent", async () => {
    const owner = await ctx.signUpOwner();
    const [ana, bob, cy] = [await addPerson("Ana Example"), await addPerson("Bob Example"), await addPerson("Cy Example")];
    const id = (await post(owner, { happenedOn: "2026-03-01", title: "x", personIds: [ana, bob] })).json().id;
    const names = async () =>
      (await owner.inject({ url: `/api/v1/journal/${id}` })).json().people.map((p: { displayName: string }) => p.displayName);
    expect(await names()).toEqual(["Ana Example", "Bob Example"]);
    await owner.inject({ method: "PATCH", url: `/api/v1/journal/${id}`, payload: { title: "y" } });
    expect(await names()).toEqual(["Ana Example", "Bob Example"]);
    await owner.inject({ method: "PATCH", url: `/api/v1/journal/${id}`, payload: { personIds: [bob, cy] } });
    expect(await names()).toEqual(["Bob Example", "Cy Example"]);
    await owner.inject({ method: "PATCH", url: `/api/v1/journal/${id}`, payload: { personIds: [] } });
    expect(await names()).toEqual([]);
  });

  it("omits people in the trash from an entry but keeps the entry", async () => {
    const owner = await ctx.signUpOwner();
    const ana = await addPerson("Ana Example");
    const bob = await addPerson("Bob Example");
    const id = (await post(owner, { happenedOn: "2026-03-01", title: "x", personIds: [ana, bob] })).json().id;
    await ctx.db.update(people).set({ deletedAt: new Date() }).where(eq(people.id, bob));
    const list = (await owner.inject({ url: "/api/v1/journal" })).json();
    expect(list.items).toHaveLength(1);
    expect(list.items[0].people).toEqual([{ id: ana, displayName: "Ana Example" }]);
    expect((await owner.inject({ url: `/api/v1/journal/${id}` })).json().people).toHaveLength(1);
  });

  it("keeps the link to a person in the trash when the entry is edited, so a restore brings it back", async () => {
    const owner = await ctx.signUpOwner();
    const ana = await addPerson("Ana Example");
    const bob = await addPerson("Bob Example");
    const id = (await post(owner, { happenedOn: "2026-03-01", title: "x", personIds: [ana, bob] })).json().id;
    await ctx.db.update(people).set({ deletedAt: new Date() }).where(eq(people.id, bob));
    // The form only knows the visible people.
    await owner.inject({ method: "PATCH", url: `/api/v1/journal/${id}`, payload: { title: "y", personIds: [ana] } });
    await ctx.db.update(people).set({ deletedAt: null }).where(eq(people.id, bob));
    const entry = (await owner.inject({ url: `/api/v1/journal/${id}` })).json();
    expect(entry.people.map((p: { displayName: string }) => p.displayName).sort()).toEqual(["Ana Example", "Bob Example"]);
  });

  it("lists newest first with filters and pagination", async () => {
    const owner = await ctx.signUpOwner();
    const ana = await addPerson("Ana Example");
    await post(owner, { happenedOn: "2026-01-10", kind: "call", title: "Café com a Ana", personIds: [ana] });
    await post(owner, { happenedOn: "2026-02-10", kind: "meeting", body: "Quarterly plan" });
    await post(owner, { happenedOn: "2026-03-10", kind: "note", title: "Idea", body: "100% sure" });
    const titles = async (query: string) =>
      (await owner.inject({ url: `/api/v1/journal${query}` })).json().items.map((e: { happenedOn: string }) => e.happenedOn);

    expect(await titles("")).toEqual(["2026-03-10", "2026-02-10", "2026-01-10"]);
    expect(await titles("?limit=1&offset=1")).toEqual(["2026-02-10"]);
    expect((await owner.inject({ url: "/api/v1/journal?limit=1" })).json().total).toBe(3);
    expect(await titles("?kind=call")).toEqual(["2026-01-10"]);
    expect(await titles(`?personId=${ana}`)).toEqual(["2026-01-10"]);
    expect(await titles("?from=2026-02-01&to=2026-02-28")).toEqual(["2026-02-10"]);
    expect(await titles("?q=CAFE")).toEqual(["2026-01-10"]);
    expect(await titles("?q=quarterly")).toEqual(["2026-02-10"]);
    expect(await titles("?q=100%25")).toEqual(["2026-03-10"]);
    expect(await titles("?q=%25")).toEqual(["2026-03-10"]);
    expect(await titles("?q=nothing")).toEqual([]);
    expect((await owner.inject({ url: "/api/v1/journal?kind=visit" })).statusCode).toBe(400);
    expect((await owner.inject({ url: "/api/v1/journal?from=yesterday" })).statusCode).toBe(400);
  });

  it("moves last_contact_at forward for non-note entries, never back", async () => {
    const owner = await ctx.signUpOwner();
    const ana = await addPerson("Ana Example");
    await post(owner, { happenedOn: "2026-03-01", kind: "note", title: "Just a note", personIds: [ana] });
    expect(await lastContact(ana)).toBeNull();

    const call = (await post(owner, { happenedOn: "2026-03-05", kind: "call", title: "Call", personIds: [ana] })).json();
    expect(await lastContact(ana)).toBe("2026-03-05T12:00:00.000Z");

    await post(owner, { happenedOn: "2026-02-01", kind: "meeting", title: "Older", personIds: [ana] });
    expect(await lastContact(ana)).toBe("2026-03-05T12:00:00.000Z");

    await owner.inject({ method: "PATCH", url: `/api/v1/journal/${call.id}`, payload: { happenedOn: "2026-03-20" } });
    expect(await lastContact(ana)).toBe("2026-03-20T12:00:00.000Z");

    // Editing the date backwards and deleting do not rewind it.
    await owner.inject({ method: "PATCH", url: `/api/v1/journal/${call.id}`, payload: { happenedOn: "2026-03-02" } });
    await owner.inject({ method: "DELETE", url: `/api/v1/journal/${call.id}` });
    expect(await lastContact(ana)).toBe("2026-03-20T12:00:00.000Z");
  });

  it("exposes service helpers for other features", async () => {
    const owner = await ctx.signUpOwner();
    const ana = await addPerson("Ana Example");
    await post(owner, { happenedOn: "2026-01-01", title: "Old" });
    await post(owner, { happenedOn: "2026-02-01", title: "Mine", personIds: [ana] });
    expect((await listRecentEntries(ctx.db, 1)).map((e) => e.title)).toEqual(["Mine"]);
    const mine = await listEntriesOfPerson(ctx.db, ana, { limit: 10, offset: 0 });
    expect(mine.total).toBe(1);
    expect(mine.items[0]?.title).toBe("Mine");
  });
});
