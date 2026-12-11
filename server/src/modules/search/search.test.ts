import { describe, expect, it } from "vitest";
import { groups, journalEntries, people } from "../../db/schema.js";
import { normalizeForSearch } from "../../lib/text.js";
import { API_HEADERS, useTestApp } from "../../test/helpers.js";

const ctx = useTestApp();

async function addPerson(displayName: string, deleted = false): Promise<string> {
  const [row] = await ctx.db
    .insert(people)
    .values({ displayName, searchText: normalizeForSearch(displayName), deletedAt: deleted ? new Date() : null })
    .returning({ id: people.id });
  return row!.id;
}

async function addEntry(values: { title?: string; body?: string; deleted?: boolean; happenedOn?: string }): Promise<void> {
  await ctx.db.insert(journalEntries).values({
    happenedOn: values.happenedOn ?? "2026-03-01",
    title: values.title ?? null,
    body: values.body ?? null,
    deletedAt: values.deleted ? new Date() : null,
  });
}

type Owner = Awaited<ReturnType<typeof ctx.signUpOwner>>;
async function search(owner: Owner, q: string, limit?: number) {
  const res = await owner.inject({ url: `/api/v1/search?q=${encodeURIComponent(q)}${limit ? `&limit=${limit}` : ""}` });
  expect(res.statusCode).toBe(200);
  return res.json() as {
    people: { id: string; displayName: string }[];
    groups: { name: string }[];
    journal: { title: string | null; snippet: string | null }[];
  };
}
const names = (r: { people: { displayName: string }[] }) => r.people.map((p) => p.displayName);

describe("search", () => {
  it("requires a session", async () => {
    await ctx.signUpOwner();
    expect((await ctx.app.inject({ url: "/api/v1/search?q=ana", headers: API_HEADERS })).statusCode).toBe(401);
  });

  it("finds people ignoring case and accents, tolerating typos, and not unrelated words", async () => {
    const owner = await ctx.signUpOwner();
    await addPerson("João Silva");
    await addPerson("Maria Souza");
    expect(names(await search(owner, "JOAO SILV"))).toEqual(["João Silva"]);
    expect(names(await search(owner, "joão"))).toEqual(["João Silva"]);
    expect(names(await search(owner, "jaoo"))).toEqual(["João Silva"]);
    expect(names(await search(owner, "silvq"))).toEqual(["João Silva"]);
    expect(names(await search(owner, "zebra"))).toEqual([]);
  });

  it("ranks substring matches before typo matches", async () => {
    const owner = await ctx.signUpOwner();
    await addPerson("Marta Fuzzy");
    await addPerson("Mario Exact");
    await addPerson("Marcio Other");
    // "mario" is a substring of one name; the others only resemble it.
    expect((await search(owner, "mario")).people[0]!.displayName).toBe("Mario Exact");
  });

  it("never returns people from the trash", async () => {
    const owner = await ctx.signUpOwner();
    await addPerson("Ana Example", true);
    await addPerson("Ana Visible");
    expect(names(await search(owner, "ana"))).toEqual(["Ana Visible"]);
  });

  it("searches groups by name, accent-insensitively", async () => {
    const owner = await ctx.signUpOwner();
    await ctx.db.insert(groups).values([{ name: "Família" }, { name: "Work" }]);
    expect((await search(owner, "familia")).groups.map((g) => g.name)).toEqual(["Família"]);
  });

  it("searches journal titles and bodies, without the trash", async () => {
    const owner = await ctx.signUpOwner();
    await addEntry({ title: "Café com a Ana", body: "falamos de viagem" });
    await addEntry({ body: "Viagem para o CAFÉ do bairro", happenedOn: "2026-04-01" });
    await addEntry({ title: "Café antigo", deleted: true });
    const found = await search(owner, "cafe");
    // Title matches come first, then the body-only match.
    expect(found.journal.map((e) => e.title)).toEqual(["Café com a Ana", null]);
    expect(found.journal[1]!.snippet).toBe("Viagem para o CAFÉ do bairro");
  });

  it("treats LIKE wildcards typed by the user as plain text", async () => {
    const owner = await ctx.signUpOwner();
    await addPerson("Ana 100% Example");
    await addPerson("Ana Plain");
    await addEntry({ title: "100% done" });
    await addEntry({ title: "Ordinary" });
    const percent = await search(owner, "100%");
    expect(names(percent)).toEqual(["Ana 100% Example"]);
    expect(percent.journal.map((e) => e.title)).toEqual(["100% done"]);
    expect(names(await search(owner, "a_a"))).toEqual([]);
    expect((await search(owner, "%%")).journal).toEqual([]);
  });

  it("answers empty lists for queries under 2 characters without querying", async () => {
    const owner = await ctx.signUpOwner();
    await addPerson("Ana Example");
    const empty = { people: [], groups: [], journal: [] };
    expect(await search(owner, "a")).toEqual(empty);
    expect(await search(owner, "  é ")).toEqual(empty);
    expect(await search(owner, "")).toEqual(empty);
  });

  it("limits each category and validates limit", async () => {
    const owner = await ctx.signUpOwner();
    for (const n of ["Ana One", "Ana Two", "Ana Three"]) await addPerson(n);
    expect((await search(owner, "ana", 2)).people).toHaveLength(2);
    expect((await owner.inject({ url: "/api/v1/search?q=ana&limit=0" })).statusCode).toBe(400);
    expect((await owner.inject({ url: "/api/v1/search?q=ana&limit=21" })).statusCode).toBe(400);
  });
});
