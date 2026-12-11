import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { people } from "../../db/schema.js";
import { type Inject, useTestApp } from "../../test/helpers.js";

const ctx = useTestApp();
const UNKNOWN_ID = "01900000-0000-7000-8000-000000000000";

async function create(owner: { inject: Inject }, payload: Record<string, unknown>) {
  const res = await owner.inject({ method: "POST", url: "/api/v1/people", payload });
  expect(res.statusCode).toBe(201);
  return res.json();
}

async function searchText(id: string): Promise<string> {
  const [row] = await ctx.db.select({ s: people.searchText }).from(people).where(eq(people.id, id));
  return row!.s;
}

describe("people", () => {
  it("requires a session", async () => {
    await ctx.signUpOwner();
    expect((await ctx.app.inject({ url: "/api/v1/people" })).statusCode).toBe(401);
  });

  it("creates, reads, updates and soft-deletes a person", async () => {
    const owner = await ctx.signUpOwner();
    const group = (await owner.inject({ method: "POST", url: "/api/v1/groups", payload: { name: "Friends" } })).json();
    const person = await create(owner, {
      firstName: " Ana ",
      lastName: "Example",
      pronouns: "she/her",
      notes: "",
      keepInTouchDays: 30,
      contactPoints: [
        { kind: "phone", value: "+1 555 0100", isPrimary: true },
        { kind: "email", label: "Work", value: "ana@example.com" },
      ],
      fields: [{ label: "Company", value: "Example Inc." }],
      groupIds: [group.id, group.id],
    });
    expect(person).toMatchObject({
      firstName: "Ana",
      displayName: "Ana Example",
      notes: null,
      favorite: false,
      keepInTouchDays: 30,
      lastContactAt: null,
      fields: [{ label: "Company", value: "Example Inc.", position: 0 }],
      groups: [{ id: group.id, name: "Friends", color: null }],
    });
    expect(person.contactPoints).toMatchObject([
      { kind: "phone", value: "+1 555 0100", isPrimary: true, position: 0, label: null },
      { kind: "email", value: "ana@example.com", isPrimary: false, position: 1, label: "Work" },
    ]);
    expect((await owner.inject({ url: `/api/v1/people/${person.id}` })).json()).toEqual(person);

    const updated = await owner.inject({
      method: "PATCH",
      url: `/api/v1/people/${person.id}`,
      payload: { favorite: true, pronouns: null },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ favorite: true, pronouns: null, displayName: "Ana Example", keepInTouchDays: 30 });
    expect(updated.json().contactPoints).toHaveLength(2);

    expect((await owner.inject({ method: "DELETE", url: `/api/v1/people/${person.id}` })).statusCode).toBe(204);
    const [row] = await ctx.db.select({ deletedAt: people.deletedAt }).from(people).where(eq(people.id, person.id));
    expect(row!.deletedAt).not.toBeNull();
  });

  it("replaces each array present in a PATCH and keeps the absent ones", async () => {
    const owner = await ctx.signUpOwner();
    const [g1, g2] = await Promise.all(
      ["Family", "Work"].map(async (name) => (await owner.inject({ method: "POST", url: "/api/v1/groups", payload: { name } })).json()),
    );
    const person = await create(owner, {
      nickname: "Bia",
      contactPoints: [{ kind: "email", value: "bia@example.com" }],
      fields: [{ label: "Pet", value: "Rex" }],
      groupIds: [g1.id],
    });
    const url = `/api/v1/people/${person.id}`;

    const onlyPoints = (
      await owner.inject({ method: "PATCH", url, payload: { contactPoints: [{ kind: "url", value: "https://example.com" }] } })
    ).json();
    expect(onlyPoints.contactPoints.map((p: { value: string }) => p.value)).toEqual(["https://example.com"]);
    expect(onlyPoints.fields).toHaveLength(1);
    expect(onlyPoints.groups).toHaveLength(1);

    const replaced = (await owner.inject({ method: "PATCH", url, payload: { fields: [], groupIds: [g2.id] } })).json();
    expect(replaced.fields).toEqual([]);
    expect(replaced.groups.map((g: { name: string }) => g.name)).toEqual(["Work"]);
    expect(replaced.contactPoints).toHaveLength(1);

    const unknownGroup = await owner.inject({ method: "PATCH", url, payload: { fields: [], groupIds: [UNKNOWN_ID] } });
    expect(unknownGroup.statusCode).toBe(404);
    // The failed PATCH changed nothing (one transaction).
    expect((await owner.inject({ url })).json().groups.map((g: { name: string }) => g.name)).toEqual(["Work"]);
  });

  it("allows one primary contact point per kind", async () => {
    const owner = await ctx.signUpOwner();
    const twoPrimaryPhones = await owner.inject({
      method: "POST",
      url: "/api/v1/people",
      payload: {
        firstName: "Ana",
        contactPoints: [
          { kind: "phone", value: "+1 555 0100", isPrimary: true },
          { kind: "phone", value: "+1 555 0101", isPrimary: true },
        ],
      },
    });
    expect(twoPrimaryPhones.statusCode).toBe(400);
    expect(twoPrimaryPhones.json().error.details.issues[0].path).toBe("contactPoints.1.isPrimary");

    await create(owner, {
      firstName: "Ana",
      contactPoints: [
        { kind: "phone", value: "+1 555 0100", isPrimary: true },
        { kind: "email", value: "ana@example.com", isPrimary: true },
      ],
    });
  });

  it("derives the display name and refuses a person without a name", async () => {
    const owner = await ctx.signUpOwner();
    expect((await create(owner, { firstName: "Ana", lastName: "Example", displayName: "Aninha" })).displayName).toBe("Aninha");
    expect((await create(owner, { lastName: "Example" })).displayName).toBe("Example");
    const nick = await create(owner, { nickname: "Zé", displayName: "" });
    expect(nick.displayName).toBe("Zé");

    for (const payload of [{}, { displayName: "  ", notes: "x" }]) {
      const res = await owner.inject({ method: "POST", url: "/api/v1/people", payload });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe("VALIDATION_ERROR");
    }

    const url = `/api/v1/people/${nick.id}`;
    // A derived display name follows the names...
    expect((await owner.inject({ method: "PATCH", url, payload: { firstName: "José" } })).json().displayName).toBe("José");
    // ...one typed by the owner stays.
    await owner.inject({ method: "PATCH", url, payload: { displayName: "Zezinho" } });
    expect((await owner.inject({ method: "PATCH", url, payload: { lastName: "Example" } })).json().displayName).toBe("Zezinho");

    const noName = await owner.inject({
      method: "PATCH",
      url,
      payload: { firstName: null, lastName: "", nickname: null, displayName: null },
    });
    expect(noName.statusCode).toBe(400);
    expect(noName.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("keeps the search text in step with names and contact values", async () => {
    const owner = await ctx.signUpOwner();
    const person = await create(owner, { firstName: "José", contactPoints: [{ kind: "phone", value: "+1 555 0100" }] });
    expect(await searchText(person.id)).toBe("jose jose +1 555 0100 15550100");
    // A phone is found however it is typed.
    for (const q of ["555 0100", "(555) 0100", "555-0100", "5550100", "+1 (555) 0100"]) {
      const found = await owner.inject({ url: `/api/v1/people?q=${encodeURIComponent(q)}` });
      expect(found.json().total, q).toBe(1);
    }
    expect((await owner.inject({ url: "/api/v1/people?q=555-0199" })).json().total).toBe(0);

    await owner.inject({
      method: "PATCH",
      url: `/api/v1/people/${person.id}`,
      payload: { nickname: "Zé", contactPoints: [{ kind: "email", value: "Jose@Example.com" }] },
    });
    expect(await searchText(person.id)).toBe("jose jose ze jose@example.com");
  });

  it("hides people in the trash from get, patch, delete, contacted and the list", async () => {
    const owner = await ctx.signUpOwner();
    const person = await create(owner, { firstName: "Ana" });
    const url = `/api/v1/people/${person.id}`;
    await owner.inject({ method: "DELETE", url });

    expect((await owner.inject({ url })).statusCode).toBe(404);
    expect((await owner.inject({ method: "PATCH", url, payload: { favorite: true } })).statusCode).toBe(404);
    expect((await owner.inject({ method: "DELETE", url })).statusCode).toBe(404);
    expect((await owner.inject({ method: "POST", url: `${url}/contacted` })).statusCode).toBe(404);
    expect((await owner.inject({ url: "/api/v1/people" })).json()).toEqual({ items: [], total: 0 });
  });

  it("records contacts without ever moving the date backwards", async () => {
    const owner = await ctx.signUpOwner();
    const person = await create(owner, { firstName: "Ana" });
    const contacted = `/api/v1/people/${person.id}/contacted`;

    const first = await owner.inject({ method: "POST", url: contacted, payload: { date: "2026-03-10" } });
    expect(first.json().lastContactAt).toBe("2026-03-10T12:00:00.000Z");
    const older = await owner.inject({ method: "POST", url: contacted, payload: { date: "2025-01-01" } });
    expect(older.json().lastContactAt).toBe("2026-03-10T12:00:00.000Z");

    const before = Date.now();
    const today = (await owner.inject({ method: "POST", url: contacted })).json();
    expect(new Date(today.lastContactAt).getTime()).toBeGreaterThanOrEqual(before - 1000);

    for (const payload of [{ date: "2026-13-01" }, { date: "3000-01-01" }]) {
      const res = await owner.inject({ method: "POST", url: contacted, payload });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("validates input", async () => {
    const owner = await ctx.signUpOwner();
    const payloads = [
      { firstName: "Ana", keepInTouchDays: 0 },
      { firstName: "Ana", contactPoints: [{ kind: "fax", value: "1" }] },
      { firstName: "Ana", contactPoints: [{ kind: "email", value: " " }] },
      { firstName: "Ana", fields: [{ label: "", value: "x" }] },
      { firstName: "Ana", groupIds: ["not-a-uuid"] },
    ];
    for (const payload of payloads) {
      const res = await owner.inject({ method: "POST", url: "/api/v1/people", payload });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("answers 404 for unknown or malformed ids", async () => {
    const owner = await ctx.signUpOwner();
    for (const id of [UNKNOWN_ID, "not-a-uuid"]) {
      const url = `/api/v1/people/${id}`;
      expect((await owner.inject({ url })).statusCode).toBe(404);
      expect((await owner.inject({ method: "PATCH", url, payload: { favorite: true } })).statusCode).toBe(404);
      expect((await owner.inject({ method: "DELETE", url })).statusCode).toBe(404);
      expect((await owner.inject({ method: "POST", url: `${url}/contacted` })).statusCode).toBe(404);
    }
  });
});
