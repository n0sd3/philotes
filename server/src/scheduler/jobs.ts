import type { FastifyBaseLogger } from "fastify";
import type { Db } from "../db/client.js";
import type { MailRuntime } from "../mail/runtime.js";
import { mailJob } from "./mail.js";
import { reminderNotificationsJob } from "./reminderNotifications.js";
import { trashPurgeJob } from "./trashPurge.js";

// `mail` is optional so the jobs that do not need it can be run alone (tests).
export type JobContext = { db: Db; log: FastifyBaseLogger; now: Date; mail?: MailRuntime | null };

/** A background job. It runs every scheduler tick, so it must be idempotent (see `notifications.occurrence_key`). */
export type Job = { name: string; run: (ctx: JobContext) => Promise<void> };

/**
 * Registration point: one line per job, e.g. `reminderNotificationsJob` (dates) and `trashPurgeJob` (trash),
 * each defined in its own file in this directory.
 */
export const jobs: Job[] = [reminderNotificationsJob, trashPurgeJob, mailJob];
