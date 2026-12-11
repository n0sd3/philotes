import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { people, relationshipTypes } from "../../db/schema.js";
import { useTestApp } from "../../test/helpers.js";

const ctx = useTestApp();
const UNKNOWN_ID = "01900000-0000-7000-8000-000000000000";

async function addPerson(displayName: string, deleted = false): Promise<string> {
  const [row] = await ctx.db
    .insert(people)
    .values({ displayName, deletedAt: deleted ? new Date() : null })
    .returning({ id: people.id });
  return row!.id;
}

type TypeRow = { id: string; key: string | null; name: string | null; inverseTypeId: string | null };

async function owner() {
  const o = await ctx.signUpOwner();
  const types = ((await o.inject({ url: "/api/v1/relationship-types" })).json().items as TypeRow[]);
  const byKey = (key: string) => types.find((t) => t.key === key)!;
  const link = (fromPersonId: string, toPersonId: string, typeId: string, notes?: string) =>
    o.inject({ method: "POST", url: "/api/v1/relationships", payload: { fromPersonId, toPersonId, typeId, notes } });
  const edgesOf = async (personId: string) => (await o.inject({ url: `/api/v1/people/${personId}/relationships` })).json();
  return { o, byKey, link, edgesOf };
}

describe("relationship types", () => {
  it("lists the seeded system types in order, parents linked to their inverse", async () => {
    const { o, byKey } = await owner();
    const { items, total } = (await o.inject({ url: "/api/v1/relationship-types" })).json();
    expect(total).toBe(20);
    expect(items[0].key).toBe("partner");
    expect(byKey("parent").inverseTypeId).toBe(byKey("child").id);
    expect(byKey("friend").inverseTypeId).toBe(byKey("friend").id);
  });

  it("requires a session", async () => {
    expect((await ctx.app.inject({ url: "/api/v1/relationship-types" })).statusCode).toBe(401);
  });

  it("creates a symmetric custom type and an inverse pair", async () => {
    const { o } = await owner();
    const sym = (await o.inject({ method: "POST", url: "/api/v1/relationship-types", payload: { name: " Teammate " } })).json();
    expect(sym).toMatchObject({ key: null, name: "Teammate", inverseTypeId: sym.id });

    const res = await o.inject({
      method: "POST",
      url: "/api/v1/relationship-types",
      payload: { name: "Godparent", inverseName: "Godchild" },
    });
    expect(res.statusCode).toBe(201);
    const first = res.json();
    const all = (await o.inject({ url: "/api/v1/relationship-types" })).json().items as TypeRow[];
    const second = all.find((t) => t.name === "Godchild")!;
    expect(first.inverseTypeId).toBe(second.id);
    expect(second.inverseTypeId).toBe(first.id);
  });

  it("validates input", async () => {
    const { o } = await owner();
    for (const payload of [{}, { name: "" }, { name: "A", inverseName: "" }]) {
      const res = await o.inject({ method: "POST", url: "/api/v1/relationship-types", payload });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("renames custom types only", async () => {
    const { o, byKey } = await owner();
    const custom = (await o.inject({ method: "POST", url: "/api/v1/relationship-types", payload: { name: "Teammate" } })).json();
    const renamed = await o.inject({ method: "PATCH", url: `/api/v1/relationship-types/${custom.id}`, payload: { name: "Crew" } });
    expect(renamed.json().name).toBe("Crew");

    const system = await o.inject({ method: "PATCH", url: `/api/v1/relationship-types/${byKey("friend").id}`, payload: { name: "X" } });
    expect(system.statusCode).toBe(409);
    expect(system.json().error.code).toBe("RELATIONSHIP_TYPE_IS_SYSTEM");
    expect((await o.inject({ method: "PATCH", url: `/api/v1/relationship-types/${UNKNOWN_ID}`, payload: { name: "X" } })).statusCode).toBe(404);
  });

  it("deletes a custom pair together, but not system or used types", async () => {
    const { o, byKey, link } = await owner();
    const god = (await o.inject({ method: "POST", url: "/api/v1/relationship-types", payload: { name: "Godparent", inverseName: "Godchild" } })).json();

    const system = await o.inject({ method: "DELETE", url: `/api/v1/relationship-types/${byKey("friend").id}` });
    expect(system.statusCode).toBe(409);
    expect(system.json().error.code).toBe("RELATIONSHIP_TYPE_IS_SYSTEM");

    const a = await addPerson("Ana Example");
    const b = await addPerson("Bruno Example");
    const edge = (await link(a, b, god.inverseTypeId)).json();
    // Used through the inverse side: still in use for the whole pair.
    const inUse = await o.inject({ method: "DELETE", url: `/api/v1/relationship-types/${god.id}` });
    expect(inUse.statusCode).toBe(409);
    expect(inUse.json().error.code).toBe("RELATIONSHIP_TYPE_IN_USE");

    await o.inject({ method: "DELETE", url: `/api/v1/relationships/${edge.id}` });
    expect((await o.inject({ method: "DELETE", url: `/api/v1/relationship-types/${god.id}` })).statusCode).toBe(204);
    const names = ((await o.inject({ url: "/api/v1/relationship-types" })).json().items as TypeRow[]).map((t) => t.name);
    expect(names).not.toContain("Godparent");
    expect(names).not.toContain("Godchild");
    expect((await o.inject({ method: "DELETE", url: `/api/v1/relationship-types/${god.id}` })).statusCode).toBe(404);
  });
});

describe("relationships", () => {
  it("reads an edge from both ends: the other person is <type> of the viewer", async () => {
    const { o, byKey, link, edgesOf } = await owner();
    const ana = await addPerson("Ana Example");
    const bruno = await addPerson("Bruno Example");
    // Stored (ana, bruno, parent): Bruno is the parent of Ana.
    const created = await link(ana, bruno, byKey("parent").id, "  since birth ");
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      person: { id: bruno, displayName: "Bruno Example" },
      type: { key: "parent" },
      notes: "since birth",
    });

    const fromAna = await edgesOf(ana);
    expect(fromAna.total).toBe(1);
    expect(fromAna.items[0]).toMatchObject({ person: { id: bruno }, type: { key: "parent" } });
    const fromBruno = await edgesOf(bruno);
    expect(fromBruno.items[0]).toMatchObject({ id: created.json().id, person: { id: ana }, type: { key: "child" } });
    expect((await o.inject({ url: `/api/v1/people/${UNKNOWN_ID}/relationships` })).statusCode).toBe(404);
  });

  it("orders edges by type position then name and hides people in the trash", async () => {
    const { byKey, link, edgesOf } = await owner();
    const ana = await addPerson("Ana Example");
    const zed = await addPerson("Zed Example");
    const carl = await addPerson("Carl Example");
    const gone = await addPerson("Gone Example", true);
    await link(ana, zed, byKey("friend").id);
    await link(ana, carl, byKey("friend").id);
    await link(ana, gone, byKey("friend").id);
    await link(ana, zed, byKey("sibling").id);
    const items = (await edgesOf(ana)).items as Array<{ person: { displayName: string }; type: { key: string } }>;
    expect(items.map((i) => `${i.type.key}:${i.person.displayName}`)).toEqual([
      "sibling:Zed Example",
      "friend:Carl Example",
      "friend:Zed Example",
    ]);
  });

  it("refuses a relationship with oneself", async () => {
    const { byKey, link } = await owner();
    const ana = await addPerson("Ana Example");
    const res = await link(ana, ana, byKey("friend").id);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("answers 404 for unknown or trashed people and unknown types", async () => {
    const { byKey, link } = await owner();
    const ana = await addPerson("Ana Example");
    const gone = await addPerson("Gone Example", true);
    expect((await link(ana, UNKNOWN_ID, byKey("friend").id)).statusCode).toBe(404);
    expect((await link(UNKNOWN_ID, ana, byKey("friend").id)).statusCode).toBe(404);
    expect((await link(ana, gone, byKey("friend").id)).statusCode).toBe(404);
    expect((await link(gone, ana, byKey("friend").id)).statusCode).toBe(404);
    expect((await link(ana, await addPerson("Bruno Example"), UNKNOWN_ID)).statusCode).toBe(404);
  });

  it("refuses duplicates, including the mirror through the inverse type", async () => {
    const { byKey, link } = await owner();
    const ana = await addPerson("Ana Example");
    const bruno = await addPerson("Bruno Example");
    expect((await link(ana, bruno, byKey("parent").id)).statusCode).toBe(201);
    for (const [from, to, type] of [
      [ana, bruno, "parent"],
      [bruno, ana, "child"],
    ] as const) {
      const res = await link(from, to, byKey(type).id);
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe("RELATIONSHIP_EXISTS");
    }
    // The opposite reading (Ana is the parent of Bruno) is a different relationship.
    expect((await link(bruno, ana, byKey("parent").id)).statusCode).toBe(201);

    expect((await link(ana, bruno, byKey("friend").id)).statusCode).toBe(201);
    expect((await link(bruno, ana, byKey("friend").id)).statusCode).toBe(409);
  });

  it("updates notes and type, keeping the duplicate rule", async () => {
    const { o, byKey, link, edgesOf } = await owner();
    const ana = await addPerson("Ana Example");
    const bruno = await addPerson("Bruno Example");
    const edge = (await link(ana, bruno, byKey("friend").id, "met at school")).json();
    const other = (await link(ana, bruno, byKey("colleague").id)).json();

    const patched = await o.inject({ method: "PATCH", url: `/api/v1/relationships/${edge.id}`, payload: { notes: "" } });
    expect(patched.json().notes).toBeNull();
    const retyped = await o.inject({ method: "PATCH", url: `/api/v1/relationships/${edge.id}`, payload: { typeId: byKey("best_friend").id } });
    expect(retyped.json().type.key).toBe("best_friend");
    expect((await edgesOf(bruno)).items.map((i: { type: { key: string } }) => i.type.key).sort()).toEqual(["best_friend", "colleague"]);

    const clash = await o.inject({ method: "PATCH", url: `/api/v1/relationships/${edge.id}`, payload: { typeId: byKey("colleague").id } });
    expect(clash.statusCode).toBe(409);
    expect(clash.json().error.code).toBe("RELATIONSHIP_EXISTS");
    expect(other.id).not.toBe(edge.id);
    expect((await o.inject({ method: "PATCH", url: `/api/v1/relationships/${UNKNOWN_ID}`, payload: { notes: "x" } })).statusCode).toBe(404);
  });

  it("deletes an edge from both ends and answers 404 afterwards", async () => {
    const { o, byKey, link, edgesOf } = await owner();
    const ana = await addPerson("Ana Example");
    const bruno = await addPerson("Bruno Example");
    const edge = (await link(ana, bruno, byKey("friend").id)).json();
    expect((await o.inject({ method: "DELETE", url: `/api/v1/relationships/${edge.id}` })).statusCode).toBe(204);
    expect((await edgesOf(bruno)).total).toBe(0);
    expect((await o.inject({ method: "DELETE", url: `/api/v1/relationships/${edge.id}` })).statusCode).toBe(404);
    expect((await o.inject({ method: "DELETE", url: "/api/v1/relationships/not-a-uuid" })).statusCode).toBe(404);
  });

  it("deleting a person removes their edges", async () => {
    const { byKey, link, edgesOf } = await owner();
    const ana = await addPerson("Ana Example");
    const bruno = await addPerson("Bruno Example");
    await link(ana, bruno, byKey("friend").id);
    await ctx.db.delete(people).where(eq(people.id, bruno));
    expect((await edgesOf(ana)).total).toBe(0);
    expect(await ctx.db.$count(relationshipTypes)).toBe(20);
  });
});
