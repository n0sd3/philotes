import { describe, expect, it } from "vitest";
import { useTestApp } from "../../test/helpers.js";
import { card, create, importFile, names, type Owner, previewFile, send, wipe } from "./transfer-helpers.js";

const ctx = useTestApp();
const ANA = card("N:Example;Ana;;;", "FN:Ana Example", "TEL;TYPE=CELL:+1 555 0100", "EMAIL:Ana@Example.com", "BDAY:1990-04-15", "CATEGORIES:Friends", "PHOTO;ENCODING=b:AAAA");
const BOB = card("N:Example;Bob;;;", "FN:Bob Example", "TEL:+1 555 0101", "X-CUSTOM:1");

describe("transfer: vCard import", () => {
  it("requires a session", async () => {
    await ctx.signUpOwner();
    expect((await ctx.app.inject({ method: "GET", url: "/api/v1/transfer/export/vcard" })).statusCode).toBe(401);
  });

  it("previews without writing anything: counts, groups to create, warnings and rejected cards", async () => {
    const owner = await ctx.signUpOwner();
    const body = [ANA, BOB, "BEGIN:VCARD\r\nFN:Broken"].join("\r\n");
    const preview = (await previewFile(owner, "vcard", body)).json();
    expect(preview.counts).toMatchObject({ people: 2, groups: 1, importantDates: 1, duplicates: 0, rejected: 1 });
    expect(preview.groupsToCreate).toEqual(["Friends"]);
    expect(preview.people).toEqual([
      { position: 1, displayName: "Ana Example", primaryPhone: "+1 555 0100", primaryEmail: "Ana@Example.com", duplicateOf: null },
      { position: 2, displayName: "Bob Example", primaryPhone: "+1 555 0101", primaryEmail: null, duplicateOf: null },
    ]);
    expect(preview.warnings).toEqual([
      { code: "photos_skipped", count: 1 },
      { code: "properties_ignored", count: 1 },
    ]);
    expect(preview.rejected).toEqual([{ position: 3, reason: "malformed" }]);
    expect(await names(owner)).toEqual([]);
    expect((await send(owner, "GET", "/groups")).json().total).toBe(0);
  });

  it("flags likely duplicates by e-mail, phone digits and name, ignoring people in the trash", async () => {
    const owner = await ctx.signUpOwner();
    await create(owner, "/people", { displayName: "Someone Else", contactPoints: [{ kind: "email", value: "ana@example.com" }] });
    await create(owner, "/people", { displayName: "Robert", contactPoints: [{ kind: "phone", value: "(1) 555-0101" }] });
    await create(owner, "/people", { displayName: "Carla Example" });
    const gone = await create(owner, "/people", { displayName: "Dan Example" });
    await send(owner, "DELETE", `/people/${gone.id}`);
    const content = [ANA, BOB, card("FN:carla  EXAMPLE"), card("FN:Dan Example")].join("\r\n");
    const preview = (await previewFile(owner, "vcard", content)).json();
    expect(preview.counts.duplicates).toBe(3);
    expect(preview.people.map((p: { duplicateOf: { displayName: string } | null }) => p.duplicateOf?.displayName ?? null)).toEqual([
      "Someone Else",
      "Robert",
      "Carla Example",
      null,
    ]);
  });

  it("imports everything in one go: people, groups, dates and a refreshed search", async () => {
    const owner = await ctx.signUpOwner();
    const res = await importFile(owner, "vcard", [ANA, BOB].join("\r\n"));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      created: { people: 2, groups: 1, importantDates: 1 },
      skippedDuplicates: 0,
      rejected: 0,
      warnings: [{ code: "photos_skipped", count: 1 }, { code: "properties_ignored", count: 1 }],
    });
    const list = (await send(owner, "GET", "/people?q=15550100")).json();
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ displayName: "Ana Example", primaryPhone: "+1 555 0100", groups: [{ name: "Friends" }] });
    const dates = (await send(owner, "GET", `/people/${list.items[0].id}/dates`)).json();
    expect(dates.items[0]).toMatchObject({ kind: "birthday", month: 4, day: 15, year: 1990 });
  });

  it("creates duplicates unless skipDuplicates is set, and reports how many it skipped", async () => {
    const owner = await ctx.signUpOwner();
    await importFile(owner, "vcard", ANA);
    const again = (await importFile(owner, "vcard", [ANA, BOB].join("\r\n"), true)).json();
    expect(again.created.people).toBe(1);
    expect(again.created.groups).toBe(0);
    expect(again.skippedDuplicates).toBe(1);
    expect(await names(owner)).toEqual(["Ana Example", "Bob Example"]);
    const forced = (await importFile(owner, "vcard", ANA)).json();
    expect(forced.created.people).toBe(1);
    expect(await names(owner)).toEqual(["Ana Example", "Ana Example", "Bob Example"]);
  });

  it("stores one primary contact point per kind even when several cards values are preferred", async () => {
    const owner = await ctx.signUpOwner();
    await importFile(owner, "vcard", card("FN:Ana Example", "TEL;PREF=1:+1 555 0100", "TEL;PREF=1:+1 555 0101", "TEL;TYPE=pref:+1 555 0102"));
    const person = (await send(owner, "GET", `/people/${(await send(owner, "GET", "/people")).json().items[0].id}`)).json();
    expect(person.contactPoints.filter((p: { isPrimary: boolean }) => p.isPrimary)).toHaveLength(1);
  });

  it("skips a malformed or invalid card, imports the rest and reports the oversized field by name", async () => {
    const owner = await ctx.signUpOwner();
    const content = [ANA, "BEGIN:VCARD\r\nFN:Broken", card("FN:Big Example", `NOTE:${"x".repeat(20001)}`), card("TEL:+1 555 0199")].join("\r\n");
    const res = (await importFile(owner, "vcard", content)).json();
    expect(res.created.people).toBe(1);
    expect(res.rejected).toBe(3);
    const preview = (await previewFile(owner, "vcard", content)).json();
    expect(preview.rejected).toEqual([
      { position: 2, reason: "malformed" },
      { position: 3, reason: "invalid", path: "notes" },
      { position: 4, reason: "no_name", path: "displayName" },
    ]);
  });

  it("accepts a body above the 1 MiB global limit on the import routes only", async () => {
    const owner = await ctx.signUpOwner();
    const big = card("FN:Big Example", `NOTE:${"x".repeat(1_500_000)}`);
    const res = await previewFile(owner, "vcard", big);
    expect(res.statusCode).toBe(200);
    expect(res.json().counts).toMatchObject({ people: 0, rejected: 1 });
    expect((await send(owner, "POST", "/groups", { name: "n", description: "x".repeat(1_500_000) })).statusCode).toBe(413);
  });

  it("answers TRANSFER_INVALID_FILE for text that is not a vCard or a backup, and 400 for a bad body", async () => {
    const owner = await ctx.signUpOwner();
    for (const [format, content] of [
      ["vcard", "just some text"],
      ["json", "{ not json"],
      ["json", JSON.stringify({ format: "philotes-export", version: 2 })],
      ["json", JSON.stringify([1, 2])],
    ] as const) {
      const res = await previewFile(owner, format, content);
      expect(res.statusCode, content).toBe(400);
      expect(res.json().error.code).toBe("TRANSFER_INVALID_FILE");
    }
    const bad = await send(owner, "POST", "/transfer/import", { format: "xml", content: "x" });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe("VALIDATION_ERROR");
  });
});

describe("transfer: export", () => {
  it("downloads vCard 4.0 for everyone outside the trash", async () => {
    const owner = await ctx.signUpOwner();
    await create(owner, "/people", { firstName: "Ana", lastName: "Example", contactPoints: [{ kind: "phone", value: "+1 555 0100" }] });
    const gone = await create(owner, "/people", { displayName: "Dan Trashed" });
    await send(owner, "DELETE", `/people/${gone.id}`);
    const res = await send(owner, "GET", "/transfer/export/vcard");
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("text/vcard; charset=utf-8");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="philotes-contacts-\d{4}-\d{2}-\d{2}\.vcf"$/);
    expect(res.body).toContain("VERSION:4.0\r\nFN:Ana Example\r\nN:Example;Ana;;;\r\nTEL:+1 555 0100");
    expect(res.body).not.toContain("Trashed");
  });

  it("round-trips names, phones, e-mails, addresses and birthdays through vCard", async () => {
    const owner = await ctx.signUpOwner();
    const ana = await create(owner, "/people", {
      firstName: "Ana",
      lastName: "Example",
      nickname: "Ani",
      notes: "Likes tea; hates, coffee",
      contactPoints: [
        { kind: "phone", label: "cell", value: "+1 555 0100", isPrimary: true },
        { kind: "phone", value: "+1 555 0101" },
        { kind: "email", label: "work", value: "ana@example.com" },
        { kind: "address", label: "home", value: "1 Example St, Springfield, IL" },
      ],
    });
    await create(owner, `/people/${ana.id}/dates`, { kind: "birthday", month: 4, day: 15, year: 1990 });
    const bob = await create(owner, "/people", { displayName: "Só Bob Ção" });
    await create(owner, `/people/${bob.id}/dates`, { kind: "birthday", month: 2, day: 29 });
    const before = await snapshot(owner);
    const file = (await send(owner, "GET", "/transfer/export/vcard")).body;

    await wipe(ctx.db);
    expect((await importFile(owner, "vcard", file)).json().created).toMatchObject({ people: 2, importantDates: 2 });
    expect(await snapshot(owner)).toEqual(before);
  });
});

/** Names, contact points (without ids) and birthdays of everyone, ordered by name. */
async function snapshot(owner: Owner) {
  const list = (await send(owner, "GET", "/people?limit=200")).json().items as Array<{ id: string }>;
  const out = [];
  for (const { id } of list) {
    const p = (await send(owner, "GET", `/people/${id}`)).json();
    const dates = (await send(owner, "GET", `/people/${id}/dates`)).json().items;
    out.push({
      firstName: p.firstName,
      lastName: p.lastName,
      nickname: p.nickname,
      displayName: p.displayName,
      notes: p.notes,
      contactPoints: p.contactPoints.map((c: Record<string, unknown>) => ({ kind: c.kind, label: c.label, value: c.value, isPrimary: c.isPrimary })),
      birthdays: dates.map((d: Record<string, unknown>) => [d.month, d.day, d.year]),
    });
  }
  return out;
}

