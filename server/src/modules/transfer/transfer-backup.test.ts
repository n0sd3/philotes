import type { TransferExport } from "@philotes/shared";
import { describe, expect, it } from "vitest";
import { useTestApp } from "../../test/helpers.js";
import { create, importFile, names, type Owner, previewFile, send, wipe } from "./transfer-helpers.js";

const ctx = useTestApp();

describe("transfer: JSON backup", () => {
  async function fill(owner: Owner) {
    const friends = await create(owner, "/groups", { name: "Friends", color: "#43a047", description: "Close ones" });
    await create(owner, "/groups", { name: "Empty group" });
    const work = await create(owner, "/groups", { name: "Work" });
    const ana = await create(owner, "/people", {
      firstName: "Ana",
      lastName: "Example",
      pronouns: "she/her",
      howWeMet: "At a conference",
      notes: "Notes",
      favorite: true,
      keepInTouchDays: 30,
      groupIds: [friends.id],
      contactPoints: [
        { kind: "phone", label: "Cell", value: "+1 555 0100", isPrimary: true },
        { kind: "email", value: "ana@example.com" },
        { kind: "address", value: "1 Example St", details: { street: "1 Example St", city: "Springfield" } },
      ],
      fields: [{ label: "Company", value: "Example Inc." }],
    });
    const bob = await create(owner, "/people", { firstName: "Bob", lastName: "Example", groupIds: [friends.id, work.id] });
    const carla = await create(owner, "/people", { nickname: "Carla" });
    const dan = await create(owner, "/people", { displayName: "Dan Trashed" });
    await create(owner, `/people/${ana.id}/dates`, { kind: "birthday", month: 4, day: 15, year: 1990, remindDaysBefore: 3 });
    await create(owner, `/people/${ana.id}/dates`, { kind: "custom", label: "Met", month: 9, day: 1, year: 2015, recurring: false, notes: "n" });
    await send(owner, "POST", `/people/${ana.id}/contacted`, { date: "2026-01-05" });

    const types = (await send(owner, "GET", "/relationship-types")).json().items as Array<{ id: string; key: string | null }>;
    const typeId = (key: string) => types.find((t) => t.key === key)!.id;
    const godparent = await create(owner, "/relationship-types", { name: "Godparent", inverseName: "Godchild" });
    const teammate = await create(owner, "/relationship-types", { name: "Teammate" });
    await create(owner, "/relationships", { fromPersonId: ana.id, toPersonId: bob.id, typeId: typeId("parent"), notes: "Since 2000" });
    await create(owner, "/relationships", { fromPersonId: bob.id, toPersonId: carla.id, typeId: godparent.id });
    await create(owner, "/relationships", { fromPersonId: ana.id, toPersonId: carla.id, typeId: teammate.id });
    await create(owner, "/relationships", { fromPersonId: ana.id, toPersonId: dan.id, typeId: typeId("friend") });

    await create(owner, "/journal", { happenedOn: "2026-01-02", kind: "call", title: "Catch-up", body: "Talked", personIds: [ana.id, bob.id, dan.id] });
    await create(owner, "/journal", { happenedOn: "2026-01-03", kind: "note", body: "Alone" });
    await create(owner, "/reminders", { title: "Call Ana", dueOn: "2027-01-10", recurrence: "monthly", personId: ana.id, notes: "r" });
    const done = await create(owner, "/reminders", { title: "Renew passport", dueOn: "2027-03-01" });
    await send(owner, "POST", `/reminders/${done.id}/done`);
    await create(owner, "/reminders", { title: "About Dan", dueOn: "2027-01-01", personId: dan.id });
    await send(owner, "DELETE", `/people/${dan.id}`);
  }

  const exportJson = async (owner: Owner) => (await send(owner, "GET", "/transfer/export/json")).json() as TransferExport;
  const withoutStamp = (doc: TransferExport) => ({ ...doc, exportedAt: undefined });

  it("exports the content of the instance without the trash, the account, sessions or notifications", async () => {
    const owner = await ctx.signUpOwner();
    await fill(owner);
    const res = await send(owner, "GET", "/transfer/export/json");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="philotes-backup-\d{4}-\d{2}-\d{2}\.json"$/);
    const doc = res.json() as TransferExport;
    expect(doc).toMatchObject({ format: "philotes-export", version: 1 });
    expect(Object.keys(doc).sort()).toEqual(["exportedAt", "format", "groups", "journalEntries", "people", "relationshipTypes", "relationships", "reminders", "version"]);
    expect(doc.people.map((p) => p.displayName)).toEqual(["Ana Example", "Bob Example", "Carla"]);
    expect(doc.relationships).toHaveLength(3);
    expect(doc.reminders.map((r) => r.title)).toEqual(["Call Ana", "Renew passport"]);
    expect(doc.journalEntries.map((e) => e.personRefs.length)).toEqual([2, 0]);
    expect(doc.groups.map((g) => g.name)).toEqual(["Empty group", "Friends", "Work"]);
    expect(res.body).not.toContain("Trashed");
    expect(res.body).not.toContain("owner@example.test");
  });

  it("restores into an empty instance exactly what was exported", async () => {
    const owner = await ctx.signUpOwner();
    await fill(owner);
    const first = await exportJson(owner);

    await wipe(ctx.db);
    expect((await exportJson(owner)).people).toEqual([]);
    const preview = (await previewFile(owner, "json", JSON.stringify(first))).json();
    expect(preview.counts).toMatchObject({ people: 3, groups: 3, importantDates: 2, relationships: 3, reminders: 2, journalEntries: 2, duplicates: 0 });
    const result = (await importFile(owner, "json", JSON.stringify(first))).json();
    expect(result.created).toEqual({ people: 3, groups: 3, importantDates: 2, relationshipTypes: 3, relationships: 3, reminders: 2, journalEntries: 2 });
    expect(result.warnings).toEqual([]);

    expect(withoutStamp(await exportJson(owner))).toEqual(withoutStamp(first));
    // The restored people are searchable (the search text was rebuilt by the people service).
    expect((await send(owner, "GET", "/people?q=15550100")).json().total).toBe(1);
  });

  it("skips people already stored and the records that pointed to them", async () => {
    const owner = await ctx.signUpOwner();
    await fill(owner);
    const backup = JSON.stringify(await exportJson(owner));
    const preview = (await previewFile(owner, "json", backup)).json();
    expect(preview.counts.duplicates).toBe(3);
    const result = (await importFile(owner, "json", backup, true)).json();
    expect(result.created).toMatchObject({ people: 0, relationships: 0, reminders: 1, journalEntries: 1 });
    expect(result.skippedDuplicates).toBe(3);
    expect(result.warnings).toEqual([{ code: "references_dropped", count: 5 }]);
    expect(await names(owner)).toEqual(["Ana Example", "Bob Example", "Carla"]);
  });

  it("reports people of the backup that break the rules, and drops a relationship to oneself", async () => {
    const owner = await ctx.signUpOwner();
    await fill(owner);
    const backup = await exportJson(owner);
    backup.people[1]!.contactPoints = [{ kind: "phone", value: "1", isPrimary: true }, { kind: "phone", value: "2", isPrimary: true }];
    backup.people[2]!.dates = [
      { kind: "birthday", month: 1, day: 1, recurring: true },
      { kind: "birthday", month: 2, day: 2, recurring: true },
    ];
    backup.relationships.push({ from: "p1", to: "p1", type: backup.relationshipTypes[0]!.ref });
    await wipe(ctx.db);
    const preview = (await previewFile(owner, "json", JSON.stringify(backup))).json();
    expect(preview.rejected).toEqual([
      { position: 2, reason: "invalid", path: "contactPoints.1.isPrimary" },
      { position: 3, reason: "invalid", path: "dates" },
    ]);
    const result = (await importFile(owner, "json", JSON.stringify(backup))).json();
    expect(result.created).toMatchObject({ people: 1, relationships: 0 });
    expect(result.rejected).toBe(2);
    expect(await names(owner)).toEqual(["Ana Example"]);
  });
});
