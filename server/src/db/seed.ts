import { sql } from "drizzle-orm";
import type { Db } from "./client.js";
import { relationshipTypes } from "./schema.js";

// System relationship types: [key, inverse key]. Symmetric types are their own inverse.
const SYSTEM_TYPES: ReadonlyArray<readonly [string, string]> = [
  ["partner", "partner"],
  ["spouse", "spouse"],
  ["parent", "child"],
  ["child", "parent"],
  ["sibling", "sibling"],
  ["grandparent", "grandchild"],
  ["grandchild", "grandparent"],
  ["uncle_aunt", "nephew_niece"],
  ["nephew_niece", "uncle_aunt"],
  ["cousin", "cousin"],
  ["friend", "friend"],
  ["best_friend", "best_friend"],
  ["colleague", "colleague"],
  ["boss", "report"],
  ["report", "boss"],
  ["mentor", "mentee"],
  ["mentee", "mentor"],
  ["neighbour", "neighbour"],
  ["acquaintance", "acquaintance"],
  ["ex_partner", "ex_partner"],
];

/** Inserts the system relationship types that are missing and links inverses. Safe to run at every boot. */
export async function seed(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(relationshipTypes)
      .values(SYSTEM_TYPES.map(([key], position) => ({ key, position })))
      .onConflictDoNothing({ target: relationshipTypes.key });
    const pairs = sql.join(
      SYSTEM_TYPES.map(([key, inverse]) => sql`(${key}, ${inverse})`),
      sql`, `,
    );
    await tx.execute(sql`
      update relationship_types t set inverse_type_id = i.id
      from (values ${pairs}) as p(key, inverse_key)
      join relationship_types i on i.key = p.inverse_key
      where t.key = p.key and t.inverse_type_id is distinct from i.id`);
  });
}
