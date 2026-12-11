import type { FastifyBaseLogger } from "fastify";
import type { Db } from "../db/client.js";
import { reminderNotificationsJob } from "./reminderNotifications.js";
import { trashPurgeJob } from "./trashPurge.js";

export type JobContext = { db: Db; log: FastifyBaseLogger; now: Date };

/** A background job. It runs every scheduler tick, so it must be idempotent (see `notifications.occurrence_key`). */
export type Job = { name: string; run: (ctx: JobContext) => Promise<void> };

/**
 * Registration point: one line per job, e.g. `reminderNotificationsJob` (dates) and `trashPurgeJob` (trash),
 * each defined in its own file in this directory.
 */
export const jobs: Job[] = [reminderNotificationsJob, trashPurgeJob];
