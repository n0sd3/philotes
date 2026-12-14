// Test harness for server modules. Usage in a test file:
//
//   const ctx = useTestApp();
//   it("lists groups", async () => {
//     const owner = await ctx.signUpOwner();
//     const res = await owner.inject({ method: "GET", url: "/api/v1/groups" });
//     expect(res.statusCode).toBe(200);
//   });
//
// Each test file gets its own freshly migrated database (files run in parallel);
// every test starts with empty tables (system relationship types re-seeded) and a new app.
// PHILOTES_TEST_DB=embedded (tools/check.sh test-server-embedded): the same files on an in-memory PGlite per file.
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from "fastify";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach } from "vitest";
import { buildApp } from "../app.js";
import { type Database, type Db, openEmbedded, openPostgres, type RawQuery } from "../db/client.js";
import { seed } from "../db/seed.js";
import { useCheapPasswordCostForTests } from "../modules/auth/password.js";

useCheapPasswordCostForTests();

/** The run uses the embedded database: tests that only make sense on PostgreSQL are skipped with `it.skipIf`. */
export const EMBEDDED_TEST_DB = process.env.PHILOTES_TEST_DB === "embedded";

export const OWNER = { displayName: "Test Owner", email: "owner@example.test", password: "correct horse battery" };

/** Headers every state-changing request from the web app carries. */
export const API_HEADERS = { "x-philotes-request": "1" };

/** Options of buildApp besides the database and the data directory. */
export const TEST_APP_OPTIONS = {
  secretKey: process.env.SECRET_KEY ?? "test-only-secret-key-with-at-least-32-characters",
  mediaMaxBytes: 1024 * 1024,
  enableDemoChannel: true,
  // A stray install in a test must never download the real (hundreds of MB) artifacts.
  componentsFetch: (() => Promise.reject(new TypeError("no downloads in tests"))) as typeof fetch,
};

export type Inject = (options: InjectOptions) => Promise<LightMyRequestResponse>;

export type TestContext = {
  readonly app: FastifyInstance;
  /** This file's DATA_DIR (media lives in `<dataDir>/media`). */
  readonly dataDir: string;
  readonly db: Db;
  readonly database: Database;
  /** Raw SQL in both modes (the name predates the embedded mode; the connector tests use it). */
  readonly pool: RawQuery;
  /** PostgreSQL only: this file's database, for a second connection of a PostgreSQL-only test. */
  readonly databaseUrl: string;
  /** Creates the owner through POST /setup and returns an inject bound to its session cookie and the API header. */
  signUpOwner(): Promise<{ inject: Inject; cookie: string }>;
};

function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is not set; run tests through tools/check.sh test-server");
  return url;
}

async function admin<T>(run: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

/** `extra`: more buildApp options for every app of the file (the mail tests pass their mail server). */
export function useTestApp(extra: Partial<Parameters<typeof buildApp>[0]> = {}): TestContext {
  const name = `philotes_t_${randomBytes(6).toString("hex")}`;
  let database: Database | undefined;
  let databaseUrl = "";
  let app: FastifyInstance | undefined;
  // tools/check.sh points DATA_DIR at a temporary directory; each test file gets its own folder inside it.
  const dataDir = mkdtempSync(join(process.env.DATA_DIR ?? tmpdir(), "philotes-t-"));

  beforeAll(async () => {
    if (EMBEDDED_TEST_DB) {
      database = await openEmbedded();
    } else {
      await admin((c) => c.query(`create database ${name}`));
      const url = new URL(testDatabaseUrl());
      url.pathname = `/${name}`;
      databaseUrl = url.toString();
      database = openPostgres(databaseUrl, 3);
    }
    await database.migrate();
  });

  beforeEach(async () => {
    const { db } = database!;
    const { rows } = await database!.query<{ t: string }>("select tablename as t from pg_tables where schemaname = 'public'");
    await database!.query(`truncate ${rows.map((r) => `"${r.t}"`).join(", ")} restart identity cascade`);
    await seed(db);
    app = await buildApp({ db, mode: database!.mode, ...TEST_APP_OPTIONS, dataDir, ...extra });
  });

  afterEach(async () => {
    await app?.close();
  });

  afterAll(async () => {
    await database?.close();
    if (!EMBEDDED_TEST_DB) await admin((c) => c.query(`drop database if exists ${name} with (force)`));
    rmSync(dataDir, { recursive: true, force: true });
  });

  return {
    get app() {
      if (!app) throw new Error("app is only available inside a test");
      return app;
    },
    get dataDir() {
      return dataDir;
    },
    get db() {
      return database!.db;
    },
    get database() {
      return database!;
    },
    get pool() {
      return database!;
    },
    get databaseUrl() {
      if (!databaseUrl) throw new Error("databaseUrl exists only with PostgreSQL");
      return databaseUrl;
    },
    async signUpOwner() {
      const res = await this.app.inject({ method: "POST", url: "/api/v1/setup", headers: API_HEADERS, payload: OWNER });
      if (res.statusCode !== 201) throw new Error(`setup failed: ${res.statusCode} ${res.body}`);
      return { cookie: sessionCookie(res), inject: authedInject(this.app, sessionCookie(res)) };
    },
  };
}

/** `name=value` of the session cookie set by a response. */
export function sessionCookie(res: LightMyRequestResponse): string {
  const cookie = res.cookies.find((c) => c.name === "philotes_session");
  if (!cookie) throw new Error("response did not set the session cookie");
  return `${cookie.name}=${cookie.value}`;
}

export function authedInject(app: FastifyInstance, cookie: string): Inject {
  return (options) => app.inject({ ...options, headers: { ...API_HEADERS, cookie, ...options.headers } });
}
