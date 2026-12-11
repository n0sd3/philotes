// Reference module: services are plain functions taking `db` first, returning shared API types
// (ISO strings for timestamps) and throwing AppError for expected failures.
import type { CreateGroupInput, Group, GroupMember, ListParams, ListResult, UpdateGroupInput } from "@philotes/shared";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { groups, people, personGroups } from "../../db/schema.js";
import { AppError, isUniqueViolation, notFound } from "../../lib/errors.js";
import { paginate } from "../../lib/pagination.js";
import { assertPersonActive } from "../people/service.js";

// People in the trash are not members as far as the owner can see.
// Raw SQL with explicit qualification: drizzle prints `groups.id` unqualified in single-table selects,
// which inside this subquery would resolve to `p.id`.
const memberCount = sql<number>`(
  select count(*) from person_groups pg
  join people p on p.id = pg.person_id
  where pg.group_id = "groups"."id" and p.deleted_at is null
)`.mapWith(Number);

const groupColumns = {
  id: groups.id,
  name: groups.name,
  color: groups.color,
  description: groups.description,
  memberCount,
  createdAt: groups.createdAt,
  updatedAt: groups.updatedAt,
};

type GroupRow = Omit<Group, "createdAt" | "updatedAt"> & { createdAt: Date; updatedAt: Date };

function toGroup(row: GroupRow): Group {
  return { ...row, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}

function nameTaken(error: unknown): unknown {
  return isUniqueViolation(error, "groups_name_key")
    ? new AppError(409, "GROUP_NAME_TAKEN", "A group with this name already exists")
    : error;
}

export async function listGroups(db: Db, params: ListParams): Promise<ListResult<Group>> {
  return paginate(
    params,
    async ({ limit, offset }) =>
      (
        await db
          .select(groupColumns)
          .from(groups)
          .orderBy(sql`lower(${groups.name})`, asc(groups.id))
          .limit(limit)
          .offset(offset)
      ).map(toGroup),
    () => db.$count(groups),
  );
}

export async function getGroup(db: Db, id: string): Promise<Group> {
  const [row] = await db.select(groupColumns).from(groups).where(eq(groups.id, id));
  if (!row) throw notFound("Group");
  return toGroup(row);
}

export async function createGroup(db: Db, input: CreateGroupInput): Promise<Group> {
  try {
    const [row] = await db
      .insert(groups)
      .values({ name: input.name, color: input.color ?? null, description: input.description || null })
      .returning({ id: groups.id });
    return getGroup(db, row!.id);
  } catch (error) {
    throw nameTaken(error);
  }
}

export async function updateGroup(db: Db, id: string, input: UpdateGroupInput): Promise<Group> {
  const changes = {
    ...(input.name !== undefined && { name: input.name }),
    ...(input.color !== undefined && { color: input.color }),
    ...(input.description !== undefined && { description: input.description || null }),
  };
  if (Object.keys(changes).length > 0) {
    try {
      const updated = await db.update(groups).set(changes).where(eq(groups.id, id)).returning({ id: groups.id });
      if (updated.length === 0) throw notFound("Group");
    } catch (error) {
      throw nameTaken(error);
    }
  }
  return getGroup(db, id);
}

/** Deletes the group and its memberships; the people stay. */
export async function deleteGroup(db: Db, id: string): Promise<void> {
  const deleted = await db.delete(groups).where(eq(groups.id, id)).returning({ id: groups.id });
  if (deleted.length === 0) throw notFound("Group");
}

async function assertGroupExists(db: Db, id: string): Promise<void> {
  if ((await db.$count(groups, eq(groups.id, id))) === 0) throw notFound("Group");
}

export async function listMembers(db: Db, groupId: string, params: ListParams): Promise<ListResult<GroupMember>> {
  await assertGroupExists(db, groupId);
  const where = and(eq(personGroups.groupId, groupId), isNull(people.deletedAt));
  return paginate(
    params,
    ({ limit, offset }) =>
      db
        .select({ id: people.id, displayName: people.displayName })
        .from(personGroups)
        .innerJoin(people, eq(people.id, personGroups.personId))
        .where(where)
        .orderBy(sql`lower(${people.displayName})`, asc(people.id))
        .limit(limit)
        .offset(offset),
    async () => {
      const [row] = await db
        .select({ n: sql<number>`count(*)`.mapWith(Number) })
        .from(personGroups)
        .innerJoin(people, eq(people.id, personGroups.personId))
        .where(where);
      return row?.n ?? 0;
    },
  );
}

/** Adds a person to the group; adding an existing member is a no-op. */
export async function addMember(db: Db, groupId: string, personId: string): Promise<void> {
  await assertGroupExists(db, groupId);
  await assertPersonActive(db, personId);
  await db.insert(personGroups).values({ groupId, personId }).onConflictDoNothing();
}

/** Removes a person from the group; removing a non-member is a no-op. */
export async function removeMember(db: Db, groupId: string, personId: string): Promise<void> {
  await assertGroupExists(db, groupId);
  await db.delete(personGroups).where(and(eq(personGroups.groupId, groupId), eq(personGroups.personId, personId)));
}
