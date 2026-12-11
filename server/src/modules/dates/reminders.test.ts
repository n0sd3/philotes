import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { people, reminders } from "../../db/schema.js";
import { type Inject, useTestApp } from "../../test/helpers.js";
import { addDays, nextReminderDue, todayIn } from "./occurrence.js";

const ctx = useTestApp();
const UNKNOWN_ID = "01900000-0000-7000-8000-000000000000";

async function addPerson(displayName: string): Promise<string> {
  const [row] = await ctx.db.insert(people).values({ displayName }).returning({ id: people.id });
  return row!.id;
}

const today = () => todayIn("UTC", new Date());

async function create(owner: { inject: Inject }, payload: Record<string, unknown>) {
  const res = await owner.inject({ method: "POST", url: "/api/v1/reminders", payload });
  expect(res.statusCode).toBe(201);
  return res.json();
}

const titles = (res: { json: () => { items: { title: string }[] } }) => res.json().items.map((r) => r.title);

describe("reminders", () => {
  it("creates, lists, updates and deletes reminders, flagging overdue ones", async () => {
    const owner = await ctx.signUpOwner();
    const ana = await addPerson("Ana Example");
    const late = await create(owner, { title: "Return the book", dueOn: addDays(today(), -2), personId: ana });
    expect(late).toMatchObject({ recurrence: "none", doneAt: null, overdue: true, person: { id: ana, displayName: "Ana Example" } });
    const soon = await create(owner, { title: "Buy a gift", dueOn: addDays(today(), 3), notes: "" });
    expect(soon).toMatchObject({ overdue: false, person: null, notes: null });

    expect(titles(await owner.inject({ url: "/api/v1/reminders" }))).toEqual(["Return the book", "Buy a gift"]);
    expect(titles(await owner.inject({ url: `/api/v1/reminders?personId=${ana}` }))).toEqual(["Return the book"]);

    const updated = await owner.inject({
      method: "PATCH",
      url: `/api/v1/reminders/${soon.id}`,
      payload: { title: "Buy flowers", personId: ana },
    });
    expect(updated.json()).toMatchObject({ title: "Buy flowers", recurrence: "none", person: { id: ana } });
    const unlinked = await owner.inject({ method: "PATCH", url: `/api/v1/reminders/${soon.id}`, payload: { personId: null } });
    expect(unlinked.json().person).toBeNull();

    expect((await owner.inject({ method: "DELETE", url: `/api/v1/reminders/${soon.id}` })).statusCode).toBe(204);
    expect((await owner.inject({ url: "/api/v1/reminders?status=all" })).json().total).toBe(1);
  });

  it("marks a one-off reminder done and reopens it", async () => {
    const owner = await ctx.signUpOwner();
    const reminder = await create(owner, { title: "Send photos", dueOn: addDays(today(), -1) });
    const done = await owner.inject({ method: "POST", url: `/api/v1/reminders/${reminder.id}/done` });
    expect(done.statusCode).toBe(200);
    expect(done.json().doneAt).not.toBeNull();
    expect(done.json().overdue).toBe(false);
    expect((await owner.inject({ url: "/api/v1/reminders" })).json().total).toBe(0);
    expect(titles(await owner.inject({ url: "/api/v1/reminders?status=done" }))).toEqual(["Send photos"]);

    const reopened = await owner.inject({ method: "POST", url: `/api/v1/reminders/${reminder.id}/reopen` });
    expect(reopened.json()).toMatchObject({ doneAt: null, overdue: true });
    expect((await owner.inject({ url: "/api/v1/reminders?status=done" })).json().total).toBe(0);
  });

  it("moves a recurring reminder to its next occurrence after today and keeps it open", async () => {
    const owner = await ctx.signUpOwner();
    const monthly = await create(owner, { title: "Pay rent", dueOn: "2020-01-31", recurrence: "monthly" });
    const res = (await owner.inject({ method: "POST", url: `/api/v1/reminders/${monthly.id}/done` })).json();
    expect(res).toMatchObject({ doneAt: null, overdue: false, dueOn: nextReminderDue("2020-01-31", "monthly", today()) });
    expect(res.dueOn > today()).toBe(true);

    const weekly = await create(owner, { title: "Call mum", dueOn: addDays(today(), 2), recurrence: "weekly" });
    const early = (await owner.inject({ method: "POST", url: `/api/v1/reminders/${weekly.id}/done` })).json();
    expect(early.dueOn).toBe(addDays(today(), 9));
  });

  it("brings a monthly reminder on the 31st back to the 31st, and editing the due date moves the anchor", async () => {
    // Far-future dates: each /done moves exactly one step, whatever today is.
    const owner = await ctx.signUpOwner();
    const rent = await create(owner, { title: "Pay rent", dueOn: "2099-01-31", recurrence: "monthly" });
    const done = async () => (await owner.inject({ method: "POST", url: `/api/v1/reminders/${rent.id}/done` })).json().dueOn;
    expect(await done()).toBe("2099-02-28");
    // The edit form resends the unchanged date: the anchor stays on the 31st.
    const edit = { method: "PATCH" as const, url: `/api/v1/reminders/${rent.id}` };
    expect((await owner.inject({ ...edit, payload: { title: "Rent", dueOn: "2099-02-28" } })).statusCode).toBe(200);
    expect(await done()).toBe("2099-03-31");

    expect((await owner.inject({ ...edit, payload: { dueOn: "2099-04-30" } })).statusCode).toBe(200);
    expect(await done()).toBe("2099-05-30");
  });

  it("falls back to the due day for a reminder stored without an anchor (imported)", async () => {
    const owner = await ctx.signUpOwner();
    const [row] = await ctx.db
      .insert(reminders)
      .values({ title: "Imported", dueOn: "2099-01-31", recurrence: "monthly" })
      .returning({ id: reminders.id });
    const res = await owner.inject({ method: "POST", url: `/api/v1/reminders/${row!.id}/done` });
    expect(res.json().dueOn).toBe("2099-02-28");
  });

  it("validates input", async () => {
    const owner = await ctx.signUpOwner();
    for (const payload of [{}, { title: "", dueOn: today() }, { title: "x", dueOn: "2026-02-30" }, { title: "x", dueOn: today(), recurrence: "daily" }]) {
      const res = await owner.inject({ method: "POST", url: "/api/v1/reminders", payload });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe("VALIDATION_ERROR");
    }
    expect((await owner.inject({ url: "/api/v1/reminders?status=late" })).statusCode).toBe(400);
  });

  it("answers 404 for unknown ids and unknown people", async () => {
    const owner = await ctx.signUpOwner();
    expect((await owner.inject({ method: "POST", url: "/api/v1/reminders", payload: { title: "x", dueOn: today(), personId: UNKNOWN_ID } })).statusCode).toBe(404);
    for (const id of [UNKNOWN_ID, "not-a-uuid"]) {
      expect((await owner.inject({ method: "PATCH", url: `/api/v1/reminders/${id}`, payload: { title: "x" } })).statusCode).toBe(404);
      expect((await owner.inject({ method: "DELETE", url: `/api/v1/reminders/${id}` })).statusCode).toBe(404);
      expect((await owner.inject({ method: "POST", url: `/api/v1/reminders/${id}/done` })).statusCode).toBe(404);
      expect((await owner.inject({ method: "POST", url: `/api/v1/reminders/${id}/reopen` })).statusCode).toBe(404);
    }
  });

  it("hides reminders of a person in the trash", async () => {
    const owner = await ctx.signUpOwner();
    const ana = await addPerson("Ana Example");
    const reminder = await create(owner, { title: "Visit", dueOn: today(), personId: ana });
    await create(owner, { title: "Unrelated", dueOn: today() });
    await ctx.db.update(people).set({ deletedAt: new Date() }).where(eq(people.id, ana));
    expect(titles(await owner.inject({ url: "/api/v1/reminders?status=all" }))).toEqual(["Unrelated"]);
    expect((await owner.inject({ method: "POST", url: `/api/v1/reminders/${reminder.id}/done` })).statusCode).toBe(404);
    expect((await owner.inject({ method: "POST", url: "/api/v1/reminders", payload: { title: "x", dueOn: today(), personId: ana } })).statusCode).toBe(404);
  });
});
