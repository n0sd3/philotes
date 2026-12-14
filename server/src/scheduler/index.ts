import type { FastifyBaseLogger } from "fastify";
import type { Database, Db } from "../db/client.js";
import type { MailRuntime } from "../mail/runtime.js";
import { type Job, jobs as registeredJobs } from "./jobs.js";

// Arbitrary constant shared by every instance pointed at the same database.
export const LOCK_KEY = 7_041_903_111;

type SchedulerDeps = { db: Db; tryExclusive: Database["tryExclusive"]; log: FastifyBaseLogger; mail?: MailRuntime | null };

/**
 * Runs every job once, if no other process holds the scheduler lock.
 * A failing job is logged and does not stop the others. Returns false when the lock was busy.
 */
export async function runJobsOnce({ db, tryExclusive, log, mail }: SchedulerDeps, jobs: readonly Job[] = registeredJobs) {
  return tryExclusive(LOCK_KEY, async () => {
    for (const job of jobs) {
      try {
        await job.run({ db, log, now: new Date(), mail: mail ?? null });
      } catch (error) {
        log.error({ job: job.name, err: error instanceof Error ? error.message : String(error) }, "job failed");
      }
    }
  });
}

/**
 * Starts the periodic tick (main.ts only, never in tests). Returns a function that stops it and resolves
 * when the tick under way, if any, has finished (shutdown closes the database after it).
 */
export function startScheduler(deps: SchedulerDeps, intervalMs = 60_000): () => Promise<void> {
  let running: Promise<void> | undefined;
  const tick = () => {
    running ??= runJobsOnce(deps)
      .then(() => undefined)
      .catch((error: unknown) => deps.log.error({ err: error instanceof Error ? error.message : String(error) }, "scheduler tick failed"))
      .finally(() => (running = undefined));
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  tick();
  return async () => {
    clearInterval(timer);
    await running;
  };
}
