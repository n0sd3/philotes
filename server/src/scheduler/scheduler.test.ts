import pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { EMBEDDED_TEST_DB, useTestApp } from "../test/helpers.js";
import { LOCK_KEY, runJobsOnce } from "./index.js";

const ctx = useTestApp();

describe("scheduler", () => {
  const jobsWith = (ran: string[]) => [
    { name: "fails", run: vi.fn(async () => Promise.reject(new Error("boom"))) },
    { name: "works", run: async () => void ran.push("works") },
  ];

  it("runs every job even when one fails", async () => {
    const ran: string[] = [];
    expect(await runJobsOnce({ db: ctx.db, tryExclusive: ctx.database.tryExclusive, log: ctx.app.log }, jobsWith(ran))).toBe(true);
    expect(ran).toEqual(["works"]);
  });

  it.skipIf(EMBEDDED_TEST_DB)("skips the tick while another process holds the lock (PostgreSQL only: the embedded mode has one process per data folder)", async () => {
    const ran: string[] = [];
    const deps = { db: ctx.db, tryExclusive: ctx.database.tryExclusive, log: ctx.app.log };
    const holder = new pg.Client({ connectionString: ctx.databaseUrl });
    await holder.connect();
    try {
      await holder.query("select pg_advisory_lock($1)", [LOCK_KEY]);
      expect(await runJobsOnce(deps, jobsWith(ran))).toBe(false);
      await holder.query("select pg_advisory_unlock($1)", [LOCK_KEY]);
      expect(await runJobsOnce(deps, jobsWith(ran))).toBe(true);
    } finally {
      await holder.end();
    }
    expect(ran).toEqual(["works"]);
  });
});
