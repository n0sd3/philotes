import { describe, expect, it } from "vitest";
import { people, personContactPoints } from "../../db/schema.js";
import { API_HEADERS, useTestApp } from "../../test/helpers.js";

const ctx = useTestApp();

async function addPerson(displayName: string, contacts: Array<[string, string]> = [], deleted = false): Promise<string> {
  const [row] = await ctx.db
    .insert(people)
    .values({ displayName, deletedAt: deleted ? new Date() : null })
    .returning({ id: people.id });
  if (contacts.length > 0) {
    await ctx.db.insert(personContactPoints).values(contacts.map(([kind, value]) => ({ personId: row!.id, kind, value })));
  }
  return row!.id;
}

type Pair = { a: { id: string }; b: { id: string }; reason: string };

// One owner per test: the account can only be created once per fresh app.
let session: { app: unknown; owner: Awaited<ReturnType<typeof ctx.signUpOwner>> } | undefined;
async function signedIn() {
  if (session?.app !== ctx.app) session = { app: ctx.app, owner: await ctx.signUpOwner() };
  return session.owner;
}

async function pairs(query = "") {
  const owner = await signedIn();
  const res = await owner.inject({ url: `/api/v1/duplicates${query}` });
  expect(res.statusCode).toBe(200);
  return res.json() as { items: Pair[]; total: number };
}

const ids = (pair: Pair) => [pair.a.id, pair.b.id].sort();

describe("duplicates", () => {
  it("requires a session", async () => {
    const res = await ctx.app.inject({ url: "/api/v1/duplicates", headers: API_HEADERS });
    expect(res.statusCode).toBe(401);
  });

  it("pairs people with the same e-mail, ignoring case and spaces", async () => {
    const a = await addPerson("Ana Example", [["email", "ana@example.com"]]);
    const b = await addPerson("A. Sample", [["email", " ANA@Example.com "]]);
    await addPerson("Bruno Other", [["email", "bruno@example.com"]]);
    const { items, total } = await pairs();
    expect(total).toBe(1);
    expect(items[0]!.reason).toBe("email");
    expect(ids(items[0]!)).toEqual([a, b].sort());
    expect(items[0]!.a).toMatchObject({ displayName: expect.any(String), groups: [] });
  });

  it("pairs the same phone by digits, tolerating a missing country code", async () => {
    const a = await addPerson("Carla One", [["phone", "+1 555 0100 123"]]);
    const b = await addPerson("Dora Two", [["phone", "(555) 0100-123"]]);
    const { items } = await pairs();
    expect(items.map((p) => [p.reason, ...ids(p)])).toEqual([["phone", ...[a, b].sort()]]);
  });

  it("does not pair phones that only share the last digits, or are too short", async () => {
    // Same last 8 digits, but the rest differs (another country code): not the same number.
    await addPerson("Elisa One", [["phone", "+1 555 0100 123"]]);
    await addPerson("Fabio Two", [["phone", "+44 555 0100 123"]]);
    await addPerson("Gina One", [["phone", "123456"]]);
    await addPerson("Hugo Two", [["phone", "123456"]]);
    expect((await pairs()).total).toBe(0);
  });

  it("pairs very similar names but not a near miss", async () => {
    const a = await addPerson("Jonathan Smith");
    const b = await addPerson("Jonathon Smith");
    await addPerson("Ana Silva");
    await addPerson("Ana Souza");
    const { items } = await pairs();
    expect(items.map((p) => [p.reason, ...ids(p)])).toEqual([["name", ...[a, b].sort()]]);
  });

  it("lists a pair once, with the strongest reason", async () => {
    await addPerson("Ivo Example", [["email", "ivo@example.com"], ["phone", "+1 555 0100 456"]]);
    await addPerson("Ivo Example", [["email", "ivo@example.com"], ["phone", "+1 555 0100 456"]]);
    const { items, total } = await pairs();
    expect(total).toBe(1);
    expect(items.map((p) => p.reason)).toEqual(["email"]);
  });

  it("leaves out people in the trash", async () => {
    await addPerson("Joana Example", [["email", "joana@example.com"]]);
    await addPerson("Joana Example", [["email", "joana@example.com"]], true);
    expect((await pairs()).total).toBe(0);
  });

  it("pages the list and reports the total even past the end", async () => {
    for (const n of [1, 2, 3]) {
      await addPerson(`Person ${n}a`, [["email", `p${n}@example.com`]]);
      await addPerson(`Person ${n}b`, [["email", `p${n}@example.com`]]);
    }
    expect((await pairs("?limit=2")).items).toHaveLength(2);
    expect((await pairs("?limit=2&offset=2")).items).toHaveLength(1);
    expect(await pairs("?limit=2&offset=10")).toEqual({ items: [], total: 3 });
  });

  it("rejects a bad limit", async () => {
    const res = await (await signedIn()).inject({ url: "/api/v1/duplicates?limit=0" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });
});
