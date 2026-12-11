import { describe, expect, it } from "vitest";
import { people } from "../../db/schema.js";
import { API_HEADERS, useTestApp } from "../../test/helpers.js";

const ctx = useTestApp();
const UNKNOWN_ID = "01900000-0000-7000-8000-000000000000";

async function addPerson(displayName: string, deleted = false): Promise<string> {
  const [row] = await ctx.db
    .insert(people)
    .values({ displayName, deletedAt: deleted ? new Date() : null })
    .returning({ id: people.id });
  return row!.id;
}

describe("groups", () => {
  it("requires a session for every operation", async () => {
    const owner = await ctx.signUpOwner();
    const group = (await owner.inject({ method: "POST", url: "/api/v1/groups", payload: { name: "Family" } })).json();
    const anonymous = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) =>
      ctx.app.inject({ method, url, headers: API_HEADERS, payload });
    expect((await anonymous("GET", "/api/v1/groups")).statusCode).toBe(401);
    expect((await anonymous("POST", "/api/v1/groups", { name: "Other" })).statusCode).toBe(401);
    expect((await anonymous("PATCH", `/api/v1/groups/${group.id}`, { name: "Changed" })).statusCode).toBe(401);
    expect((await anonymous("DELETE", `/api/v1/groups/${group.id}`)).statusCode).toBe(401);
    // Nothing changed behind the 401s.
    const list = (await owner.inject({ url: "/api/v1/groups" })).json();
    expect(list.items.map((g: { name: string }) => g.name)).toEqual(["Family"]);
  });

  it("creates, reads, updates and deletes a group", async () => {
    const owner = await ctx.signUpOwner();
    const created = await owner.inject({
      method: "POST",
      url: "/api/v1/groups",
      payload: { name: "  Family ", color: "#AA3366", description: "" },
    });
    expect(created.statusCode).toBe(201);
    const group = created.json();
    expect(group).toMatchObject({ name: "Family", color: "#AA3366", description: null, memberCount: 0 });

    expect((await owner.inject({ url: `/api/v1/groups/${group.id}` })).json().name).toBe("Family");

    const updated = await owner.inject({
      method: "PATCH",
      url: `/api/v1/groups/${group.id}`,
      payload: { description: "Close relatives", color: null },
    });
    expect(updated.json()).toMatchObject({ name: "Family", description: "Close relatives", color: null });

    expect((await owner.inject({ method: "DELETE", url: `/api/v1/groups/${group.id}` })).statusCode).toBe(204);
    expect((await owner.inject({ url: `/api/v1/groups/${group.id}` })).statusCode).toBe(404);
  });

  it("lists groups by name with pagination", async () => {
    const owner = await ctx.signUpOwner();
    for (const name of ["work", "Book club", "Family"]) {
      await owner.inject({ method: "POST", url: "/api/v1/groups", payload: { name } });
    }
    const page = await owner.inject({ url: "/api/v1/groups?limit=2&offset=1" });
    expect(page.json().total).toBe(3);
    expect(page.json().items.map((g: { name: string }) => g.name)).toEqual(["Family", "work"]);
    expect((await owner.inject({ url: "/api/v1/groups?limit=500" })).statusCode).toBe(400);
  });

  it("refuses a duplicate name regardless of case", async () => {
    const owner = await ctx.signUpOwner();
    await owner.inject({ method: "POST", url: "/api/v1/groups", payload: { name: "Family" } });
    const dup = await owner.inject({ method: "POST", url: "/api/v1/groups", payload: { name: "FAMILY" } });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe("GROUP_NAME_TAKEN");

    const other = (await owner.inject({ method: "POST", url: "/api/v1/groups", payload: { name: "Friends" } })).json();
    const rename = await owner.inject({ method: "PATCH", url: `/api/v1/groups/${other.id}`, payload: { name: "family" } });
    expect(rename.statusCode).toBe(409);
  });

  it("validates input", async () => {
    const owner = await ctx.signUpOwner();
    for (const payload of [{}, { name: "" }, { name: "Ok", color: "red" }]) {
      const res = await owner.inject({ method: "POST", url: "/api/v1/groups", payload });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("answers 404 for unknown or malformed ids", async () => {
    const owner = await ctx.signUpOwner();
    for (const id of [UNKNOWN_ID, "not-a-uuid"]) {
      expect((await owner.inject({ url: `/api/v1/groups/${id}` })).statusCode).toBe(404);
      expect((await owner.inject({ method: "PATCH", url: `/api/v1/groups/${id}`, payload: { name: "X" } })).statusCode).toBe(404);
      expect((await owner.inject({ method: "DELETE", url: `/api/v1/groups/${id}` })).statusCode).toBe(404);
    }
  });

  it("manages members and hides people in the trash", async () => {
    const owner = await ctx.signUpOwner();
    const group = (await owner.inject({ method: "POST", url: "/api/v1/groups", payload: { name: "Friends" } })).json();
    const bruno = await addPerson("Bruno Example");
    const alice = await addPerson("alice Example");
    const trashed = await addPerson("Trashed Example", true);
    const members = `/api/v1/groups/${group.id}/members`;

    for (const id of [bruno, alice, alice]) {
      expect((await owner.inject({ method: "PUT", url: `${members}/${id}` })).statusCode).toBe(204);
    }
    expect((await owner.inject({ method: "PUT", url: `${members}/${trashed}` })).statusCode).toBe(404);
    expect((await owner.inject({ method: "PUT", url: `${members}/${UNKNOWN_ID}` })).statusCode).toBe(404);

    const list = (await owner.inject({ url: members })).json();
    expect(list).toEqual({
      items: [
        { id: alice, displayName: "alice Example" },
        { id: bruno, displayName: "Bruno Example" },
      ],
      total: 2,
    });
    expect((await owner.inject({ url: `/api/v1/groups/${group.id}` })).json().memberCount).toBe(2);

    expect((await owner.inject({ method: "DELETE", url: `${members}/${bruno}` })).statusCode).toBe(204);
    expect((await owner.inject({ url: members })).json().total).toBe(1);
    expect((await owner.inject({ url: `/api/v1/groups/${UNKNOWN_ID}/members` })).statusCode).toBe(404);
  });
});
