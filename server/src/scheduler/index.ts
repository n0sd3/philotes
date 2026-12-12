import type { FastifyBaseLogger } from "fastify";
import type pg from "pg";
import type { Db } from "../db/client.js";
import type { MailRuntime } from "../mail/runtime.js";
import { type Job, jobs as registeredJobs } from "./jobs.js";

// Arbitrary constant shared by every instance pointed at the same database.
export const LOCK_KEY = 7_041_903_111;

type SchedulerDeps = { pool: pg.Pool; db: Db; log: FastifyBaseLogger; mail?: MailRuntime | null };

/**
 * Runs every job once, if no other process holds the scheduler lock.
 * A failing job is logged and does not stop the others. Returns false when the lock was busy.
 */
export async function runJobsOnce({ pool, db, log, mail }: SchedulerDeps, jobs: readonly Job[] = registeredJobs) {
  const client = await pool.connect();
  let released = false;
  try {
    const { rows } = await client.query<{ locked: boolean }>("select pg_try_advisory_lock($1) as locked", [LOCK_KEY]);
    if (!rows[0]?.locked) return false;
    try {
      for (const job of jobs) {
        try {
          await job.run({ db, log, now: new Date(), mail: mail ?? null });
        } catch (error) {
          log.error({ job: job.name, err: error instanceof Error ? error.message : String(error) }, "job failed");
        }
      }
    } finally {
      await client.query("select pg_advisory_unlock($1)", [LOCK_KEY]).catch((error: Error) => {
        // A session lock must not go back to the pool still held: destroy the connection.
        client.release(error);
        released = true;
      });
    }
    return true;
  } finally {
    if (!released) client.release();
  }
}

/** Starts the periodic tick (main.ts only, never in tests). Returns a function that stops it. */
export function startScheduler(deps: SchedulerDeps, intervalMs = 60_000): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runJobsOnce(deps);
    } catch (error) {
      deps.log.error({ err: error instanceof Error ? error.message : String(error) }, "scheduler tick failed");
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}
