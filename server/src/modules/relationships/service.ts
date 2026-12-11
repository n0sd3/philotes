// Edges between people. Reading direction: see shared/src/relationships.ts (`to` is <type> of `from`).
import type { ListResult, Relationship, RelationshipCreateInput, RelationshipUpdateInput } from "@philotes/shared";
import { and, eq, isNull, ne, or, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Db } from "../../db/client.js";
import { people, relationshipTypes, relationships } from "../../db/schema.js";
import { AppError, isUniqueViolation, notFound } from "../../lib/errors.js";
import { assertPersonActive } from "../people/service.js";
import { getType, typeColumns } from "./types-service.js";

const exists = (): AppError => new AppError(409, "RELATIONSHIP_EXISTS", "These people already have this relationship");

/** True when (from, to, type) or its mirror (to, from, inverse type) is already stored. */
async function edgeExists(db: Db, from: string, to: string, typeId: string, ignoreId?: string): Promise<boolean> {
  const { inverseTypeId } = await getType(db, typeId);
  const same = and(eq(relationships.fromPersonId, from), eq(relationships.toPersonId, to), eq(relationships.typeId, typeId));
  const mirror = and(
    eq(relationships.fromPersonId, to),
    eq(relationships.toPersonId, from),
    eq(relationships.typeId, inverseTypeId ?? typeId),
  );
  const where = ignoreId ? and(or(same, mirror), ne(relationships.id, ignoreId)) : or(same, mirror);
  return (await db.$count(relationships, where)) > 0;
}

/**
 * Edges matching `where`, each seen from `viewer` (a SQL expression: a person id, or the edge's own
 * `from` column). The other end must not be in the trash.
 */
async function edgesSeenFrom(db: Db, viewer: SQL, where: SQL | undefined): Promise<Relationship[]> {
  const other = alias(people, "other_person");
  const inverse = alias(relationshipTypes, "inverse_type");
  const rows = await db
    .select({
      id: relationships.id,
      viewerIsFrom: sql<boolean>`${relationships.fromPersonId} = ${viewer}`,
      notes: relationships.notes,
      person: { id: other.id, displayName: other.displayName },
      type: typeColumns,
      inverse: { id: inverse.id, key: inverse.key, name: inverse.name, inverseTypeId: inverse.inverseTypeId, position: inverse.position },
    })
    .from(relationships)
    .innerJoin(relationshipTypes, eq(relationshipTypes.id, relationships.typeId))
    .leftJoin(inverse, eq(inverse.id, relationshipTypes.inverseTypeId))
    .innerJoin(
      other,
      sql`${other.id} = case when ${relationships.fromPersonId} = ${viewer} then ${relationships.toPersonId} else ${relationships.fromPersonId} end`,
    )
    .where(and(where, isNull(other.deletedAt)));
  return rows.map((row) => ({
    id: row.id,
    person: row.person,
    // A type without a stored inverse is read as symmetric.
    type: row.viewerIsFrom || !row.inverse ? row.type : row.inverse,
    notes: row.notes,
  }));
}

/** Every edge touching the person, in both directions, ordered by type position then name. */
export async function listPersonRelationships(db: Db, personId: string): Promise<ListResult<Relationship>> {
  await assertPersonActive(db, personId);
  const viewer = sql`${personId}::uuid`;
  const rows = await edgesSeenFrom(db, viewer, or(eq(relationships.fromPersonId, personId), eq(relationships.toPersonId, personId)));
  const items = rows.sort((a, b) => a.type.position - b.type.position || a.person.displayName.localeCompare(b.person.displayName) || a.id.localeCompare(b.id));
  return { items, total: items.length };
}

/** An edge seen from its `from` person. */
async function getEdge(db: Db, id: string): Promise<Relationship> {
  const [edge] = await edgesSeenFrom(db, sql`${relationships.fromPersonId}`, eq(relationships.id, id));
  if (!edge) throw notFound("Relationship");
  return edge;
}

export async function createRelationship(db: Db, input: RelationshipCreateInput): Promise<Relationship> {
  await assertPersonActive(db, input.fromPersonId);
  await assertPersonActive(db, input.toPersonId);
  if (await edgeExists(db, input.fromPersonId, input.toPersonId, input.typeId)) throw exists();
  try {
    const [row] = await db
      .insert(relationships)
      .values({ ...input, notes: input.notes || null })
      .returning({ id: relationships.id });
    return getEdge(db, row!.id);
  } catch (error) {
    throw isUniqueViolation(error, "relationships_from_to_type_key") ? exists() : error;
  }
}

export async function updateRelationship(db: Db, id: string, input: RelationshipUpdateInput): Promise<Relationship> {
  const [current] = await db.select().from(relationships).where(eq(relationships.id, id));
  if (!current) throw notFound("Relationship");
  const changes = {
    ...(input.typeId !== undefined && { typeId: input.typeId }),
    ...(input.notes !== undefined && { notes: input.notes || null }),
  };
  if (input.typeId !== undefined && input.typeId !== current.typeId) {
    if (await edgeExists(db, current.fromPersonId, current.toPersonId, input.typeId, id)) throw exists();
  }
  if (Object.keys(changes).length > 0) {
    try {
      await db.update(relationships).set(changes).where(eq(relationships.id, id));
    } catch (error) {
      throw isUniqueViolation(error, "relationships_from_to_type_key") ? exists() : error;
    }
  }
  return getEdge(db, id);
}

export async function deleteRelationship(db: Db, id: string): Promise<void> {
  const deleted = await db.delete(relationships).where(eq(relationships.id, id)).returning({ id: relationships.id });
  if (deleted.length === 0) throw notFound("Relationship");
}
