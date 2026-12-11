import type {
  ListResult,
  RelationshipType,
  RelationshipTypeCreateInput,
  RelationshipTypeUpdateInput,
} from "@philotes/shared";
import { asc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { relationshipTypes, relationships } from "../../db/schema.js";
import { AppError, notFound } from "../../lib/errors.js";

export const typeColumns = {
  id: relationshipTypes.id,
  key: relationshipTypes.key,
  name: relationshipTypes.name,
  inverseTypeId: relationshipTypes.inverseTypeId,
  position: relationshipTypes.position,
};

export async function listTypes(db: Db): Promise<ListResult<RelationshipType>> {
  const items = await db
    .select(typeColumns)
    .from(relationshipTypes)
    .orderBy(asc(relationshipTypes.position), asc(relationshipTypes.id));
  return { items, total: items.length };
}

export async function getType(db: Db, id: string): Promise<RelationshipType> {
  const [row] = await db.select(typeColumns).from(relationshipTypes).where(eq(relationshipTypes.id, id));
  if (!row) throw notFound("Relationship type");
  return row;
}

async function getCustomType(db: Db, id: string): Promise<RelationshipType> {
  const type = await getType(db, id);
  if (type.key !== null) {
    throw new AppError(409, "RELATIONSHIP_TYPE_IS_SYSTEM", "System relationship types cannot be changed");
  }
  return type;
}

/** Creates a custom type; with `inverseName` also its inverse and links both. Returns the first. */
export async function createType(db: Db, input: RelationshipTypeCreateInput): Promise<RelationshipType> {
  const id = await db.transaction(async (tx) => {
    const [last] = await tx
      .select({ max: sql<number>`coalesce(max(${relationshipTypes.position}), -1)`.mapWith(Number) })
      .from(relationshipTypes);
    const next = (last?.max ?? -1) + 1;
    const [first] = await tx.insert(relationshipTypes).values({ name: input.name, position: next }).returning({ id: relationshipTypes.id });
    let inverseId = first!.id;
    if (input.inverseName) {
      const [second] = await tx
        .insert(relationshipTypes)
        .values({ name: input.inverseName, position: next + 1, inverseTypeId: first!.id })
        .returning({ id: relationshipTypes.id });
      inverseId = second!.id;
    }
    await tx.update(relationshipTypes).set({ inverseTypeId: inverseId }).where(eq(relationshipTypes.id, first!.id));
    return first!.id;
  });
  return getType(db, id);
}

export async function updateType(db: Db, id: string, input: RelationshipTypeUpdateInput): Promise<RelationshipType> {
  await getCustomType(db, id);
  await db.update(relationshipTypes).set({ name: input.name }).where(eq(relationshipTypes.id, id));
  return getType(db, id);
}

/** Deletes a custom type together with its inverse; refused while any relationship uses either. */
export async function deleteType(db: Db, id: string): Promise<void> {
  const type = await getCustomType(db, id);
  const ids = [id, type.inverseTypeId ?? id];
  const used = await db.$count(relationships, inArray(relationships.typeId, ids));
  if (used > 0) {
    throw new AppError(409, "RELATIONSHIP_TYPE_IN_USE", "This relationship type is in use", { relationships: used });
  }
  await db.delete(relationshipTypes).where(inArray(relationshipTypes.id, ids));
}
