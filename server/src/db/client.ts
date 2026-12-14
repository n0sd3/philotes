import type { DatabaseMode } from "@philotes/shared";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { Assume } from "drizzle-orm/utils";
import { fileURLToPath } from "node:url";
import pg from "pg";
import * as schema from "./schema.js";

/** What `db.execute()` returns in both modes: node-postgres' QueryResult and PGlite's Results both carry `rows`. */
export interface DbQueryResultHKT extends PgQueryResultHKT {
  type: Rows<Assume<this["row"], Record<string, unknown>>>;
}
type Rows<T> = { rows: T[] };

/** The database or a transaction, in either mode. */
export type Db = PgDatabase<DbQueryResultHKT, typeof schema>;

/** Raw SQL with `$1` parameters. Tests use it; the application goes through `db`. */
export type RawQuery = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the same default as pg's own `query`
  query<T = any>(text: string, values?: unknown[]): Promise<{ rows: T[] }>;
};

export type Database = RawQuery & {
  mode: DatabaseMode;
  db: Db;
  /** Applies the SQL files of db/migrations that were not applied yet. */
  migrate(): Promise<void>;
  /**
   * Runs `run` only if no other process holds the lock `key`; false when it is busy. PostgreSQL: a session
   * advisory lock on a connection of its own. Embedded: one process per data folder (the lock file), so it just runs.
   */
  tryExclusive(key: number, run: () => Promise<void>): Promise<boolean>;
  /** A connection the server closed (PostgreSQL only; the query in flight already rejected to its caller). */
  onConnectionError(listener: (error: Error) => void): void;
  close(): Promise<void>;
};

// Resolved next to this file, so it works from src/ (tests) and dist/ (production).
const migrationsFolder = () => fileURLToPath(new URL("./migrations", import.meta.url));

/** PostgreSQL through a pool. When the URL has no password, `pg` reads it from `PGPASSWORD`. */
export function openPostgres(connectionString: string, max = 10): Database {
  const pool = new pg.Pool({ connectionString, max });
  // A connection the server closes (restart, failover) emits "error"; with no listener that is an uncaught
  // exception and the process stops. The pool discards the connection and a query in flight rejects to its caller.
  const ignore = () => undefined;
  pool.on("error", ignore);
  pool.on("connect", (client) => client.on("error", ignore));
  const db = drizzle({ client: pool, schema });
  return {
    mode: "postgres",
    db,
    query: <T>(text: string, values?: unknown[]) => pool.query<T & pg.QueryResultRow>(text, values),
    migrate: () => migrate(db, { migrationsFolder: migrationsFolder() }),
    async tryExclusive(key, run) {
      const client = await pool.connect();
      let released = false;
      try {
        const { rows } = await client.query<{ locked: boolean }>("select pg_try_advisory_lock($1) as locked", [key]);
        if (!rows[0]?.locked) return false;
        try {
          await run();
        } finally {
          await client.query("select pg_advisory_unlock($1)", [key]).catch((error: Error) => {
            // A session lock must not go back to the pool still held: destroy the connection.
            client.release(error);
            released = true;
          });
        }
        return true;
      } finally {
        if (!released) client.release();
      }
    },
    onConnectionError: (listener) => void pool.on("error", listener),
    close: () => pool.end(),
  };
}

/**
 * PostgreSQL compiled to WebAssembly (PGlite), in this process: `dir` is its folder, undefined = in memory (tests).
 * Loaded on demand, so the PostgreSQL mode never loads the WebAssembly. One connection: queries take turns.
 */
export async function openEmbedded(dir?: string): Promise<Database> {
  const [{ PGlite, types }, { pg_trgm }, { unaccent }, pglite, pgliteMigrator] = await Promise.all([
    import("@electric-sql/pglite"),
    import("@electric-sql/pglite/contrib/pg_trgm"),
    import("@electric-sql/pglite/contrib/unaccent"),
    import("drizzle-orm/pglite"),
    import("drizzle-orm/pglite/migrator"),
  ]);
  const client = await PGlite.create({
    dataDir: dir,
    extensions: { pg_trgm, unaccent },
    // pg returns int8 (count(*) included) as a string; PGlite would return a number or a BigInt. Same values in both modes.
    parsers: { [types.INT8]: (value: string) => value },
  });
  const db = pglite.drizzle({ client, schema });
  return {
    mode: "embedded",
    db,
    query: <T>(text: string, values?: unknown[]) => client.query<T>(text, values),
    migrate: () => pgliteMigrator.migrate(db, { migrationsFolder: migrationsFolder() }),
    tryExclusive: async (_key, run) => {
      await run();
      return true;
    },
    onConnectionError: () => undefined,
    close: () => client.close(),
  };
}

/** DATABASE_URL set: PostgreSQL. Absent: the embedded database in `<dataDir>/db`. */
export async function openDatabase(databaseUrl: string | null, embeddedDir: string): Promise<Database> {
  return databaseUrl ? openPostgres(databaseUrl) : openEmbedded(embeddedDir);
}
