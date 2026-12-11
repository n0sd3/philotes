import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import pg from "pg";
import * as schema from "./schema.js";

export type Db = NodePgDatabase<typeof schema>;

/** Opens a pool. When the URL has no password, `pg` reads it from `PGPASSWORD`. */
export function createDb(connectionString: string, max = 10): { pool: pg.Pool; db: Db } {
  const pool = new pg.Pool({ connectionString, max });
  return { pool, db: drizzle({ client: pool, schema }) };
}

/** Applies the SQL files of db/migrations that were not applied yet. */
export async function runMigrations(db: Db): Promise<void> {
  // Resolved next to this file, so it works from src/ (tests) and dist/ (production).
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("./migrations", import.meta.url)) });
}
