import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { people } from "../../db/schema.js";
import { type Inject, useTestApp } from "../../test/helpers.js";
import { getPersonSummaries } from "./service.js";

const ctx = useTestApp();

type Owner = { inject: Inject };

async function create(owner: Owner, payload: Record<string, unknown>): Promise<string> {
  const res = await owner.inject({ method: "POST", url: "/api/v1/people", payload });
  expect(res.statusCode).toBe(201);
  return res.json().id;
}

async function names(owner: Owner, query: string): Promise<string[]> {
  const res = await owner.inject({ url: `/api/v1/people${query}` });
  expect(res.statusCode).toBe(200);
  return res.json().items.map((p: { displayName: string }) => p.displayName);
}

describe("people list", () => {
  it("returns summaries with the primary phone and e-mail and the groups", async () => {
    const owner = await ctx.signUpOwner();
    const group = (await owner.inject({ method: "POST", url: "/api/v1/groups", payload: { name: "Friends", color: "#43a047" } })).json();
    const id = await create(owner, {
      firstName: "Ana",
      nickname: "Aninha",
      keepInTouchDays: 14,
      groupIds: [group.id],
      contactPoints: [
        { kind: "email", value: "first@example.com" },
        { kind: "phone", value: "+1 555 0100" },
        { kind: "email", value: "main@example.com", isPrimary: true },
      ],
    });
    expect((await owner.inject({ url: "/api/v1/people" })).json()).toEqual({
      items: [
        {
          id,
          displayName: "Ana",
          nickname: "Aninha",
          favorite: false,
          primaryPhone: "+1 555 0100",
          primaryEmail: "main@example.com",
          groups: [{ id: group.id, name: "Friends", color: "#43a047" }],
          lastContactAt: null,
          keepInTouchDays: 14,
        },
      ],
      total: 1,
    });
  });

  it("searches without accents or case, on names and contact values", async () => {
    const owner = await ctx.signUpOwner();
    await create(owner, { firstName: "José", lastName: "Example" });
    await create(owner, { firstName: "Ana", contactPoints: [{ kind: "email", value: "ana@example.com" }] });
    await create(owner, { firstName: "Percent", lastName: "100%" });

    expect(await names(owner, "?q=jose")).toEqual(["José Example"]);
    expect(await names(owner, "?q=JOSÉ%20ex")).toEqual(["José Example"]);
    expect(await names(owner, "?q=ana%40example")).toEqual(["Ana"]);
    // LIKE wildcards in the query are literal.
    expect(await names(owner, "?q=%25")).toEqual(["Percent 100%"]);
    expect(await names(owner, "?q=_")).toEqual([]);
    expect(await names(owner, "?q=%20")).toHaveLength(3);
  });

  it("filters by group and by favorite", async () => {
    const owner = await ctx.signUpOwner();
    const group = (await owner.inject({ method: "POST", url: "/api/v1/groups", payload: { name: "Work" } })).json();
    await create(owner, { firstName: "Ana", favorite: true, groupIds: [group.id] });
    await create(owner, { firstName: "Bruno", groupIds: [group.id] });
    await create(owner, { firstName: "Carla", favorite: true });

    expect(await names(owner, `?groupId=${group.id}`)).toEqual(["Ana", "Bruno"]);
    expect(await names(owner, "?favorite=true")).toEqual(["Ana", "Carla"]);
    expect(await names(owner, "?favorite=false")).toEqual(["Bruno"]);
    expect(await names(owner, `?groupId=${group.id}&favorite=true`)).toEqual(["Ana"]);
    const page = (await owner.inject({ url: `/api/v1/people?groupId=${group.id}&limit=1` })).json();
    expect(page.total).toBe(2);
    expect(page.items).toHaveLength(1);
    expect((await owner.inject({ url: "/api/v1/people?groupId=nope" })).statusCode).toBe(400);
  });

  it("sorts by name, by most recently added and by last contact", async () => {
    const owner = await ctx.signUpOwner();
    const carla = await create(owner, { firstName: "carla" });
    await create(owner, { firstName: "Ana" });
    const bruno = await create(owner, { firstName: "Bruno" });
    await owner.inject({ method: "POST", url: `/api/v1/people/${bruno}/contacted`, payload: { date: "2026-01-01" } });
    await owner.inject({ method: "POST", url: `/api/v1/people/${carla}/contacted`, payload: { date: "2026-02-01" } });

    expect(await names(owner, "")).toEqual(["Ana", "Bruno", "carla"]);
    expect(await names(owner, "?sort=recent")).toEqual(["Bruno", "Ana", "carla"]);
    expect(await names(owner, "?sort=lastContact")).toEqual(["carla", "Bruno", "Ana"]);
    expect(await names(owner, "?sort=lastContact&limit=1&offset=1")).toEqual(["Bruno"]);
    expect((await owner.inject({ url: "/api/v1/people?sort=age" })).statusCode).toBe(400);
  });

  it("returns summaries by id in the given order, including people in the trash", async () => {
    const owner = await ctx.signUpOwner();
    const ana = await create(owner, { firstName: "Ana" });
    const bruno = await create(owner, { firstName: "Bruno" });
    await ctx.db.update(people).set({ deletedAt: new Date() }).where(eq(people.id, bruno));
    const summaries = await getPersonSummaries(ctx.db, [bruno, "01900000-0000-7000-8000-000000000000", ana]);
    expect(summaries.map((s) => s.displayName)).toEqual(["Bruno", "Ana"]);
    expect(await getPersonSummaries(ctx.db, [])).toEqual([]);
  });
});
