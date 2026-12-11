import { describe, expect, it, vi } from "vitest";
import { useTestApp } from "../test/helpers.js";
import { LOCK_KEY, runJobsOnce } from "./index.js";

const ctx = useTestApp();

describe("scheduler", () => {
  it("runs every job even when one fails, and skips the tick while another process holds the lock", async () => {
    const log = ctx.app.log;
    const pool = ctx.pool;
    const ran: string[] = [];
    const jobs = [
      { name: "fails", run: vi.fn(async () => Promise.reject(new Error("boom"))) },
      { name: "works", run: async () => void ran.push("works") },
    ];
    expect(await runJobsOnce({ pool, db: ctx.db, log }, jobs)).toBe(true);
    expect(ran).toEqual(["works"]);

    const holder = await pool.connect();
    try {
      await holder.query("select pg_advisory_lock($1)", [LOCK_KEY]);
      expect(await runJobsOnce({ pool, db: ctx.db, log }, jobs)).toBe(false);
      await holder.query("select pg_advisory_unlock($1)", [LOCK_KEY]);
    } finally {
      holder.release();
    }
    expect(ran).toEqual(["works"]);
  });
});
