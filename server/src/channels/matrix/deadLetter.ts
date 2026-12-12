// Poison events: an event that keeps failing for a reason of its own would hold the sync cursor forever. Failures
// are counted per event; after enough attempts over enough time it is quarantined and skipped. Memory decides; the
// table (write-through) carries the counts across restarts. Infrastructure failures never reach this file.
import { and, eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Db } from "../../db/client.js";
import { matrixDeadLetters } from "../../db/schema.js";
import { isInfraFailure } from "./http.js";
import { MATRIX_LIMITS } from "./networks.js";

type Entry = { attempts: number; firstFailedAt: number; quarantined: boolean };

export class DeadLetters {
  private readonly entries = new Map<string, Entry>();

  constructor(
    private readonly db: Db,
    private readonly connectionId: string,
    private readonly log: FastifyBaseLogger,
    private readonly now: () => number = Date.now,
  ) {}

  /** Reads the tracked events of the connection back (at start). */
  async rehydrate(): Promise<void> {
    const rows = await this.db.select().from(matrixDeadLetters).where(eq(matrixDeadLetters.connectionId, this.connectionId));
    this.entries.clear();
    for (const row of rows) {
      this.entries.set(row.eventId, { attempts: row.attempts, firstFailedAt: row.firstFailedAt.getTime(), quarantined: row.quarantined });
    }
  }

  isQuarantined(eventId: string | undefined): boolean {
    return !!eventId && this.entries.get(eventId)?.quarantined === true;
  }

  /** Counts a failure; true when the event is (now) quarantined and may be skipped. An event without an id never is. */
  async recordFailure(eventId: string | undefined, roomId: string, error: unknown): Promise<boolean> {
    // Infrastructure is not the event's fault: it only holds the cursor (the sync never sends it here; this guards).
    if (!eventId || isInfraFailure(error)) return false;
    const previous = this.entries.get(eventId);
    if (previous?.quarantined) return true;
    const now = this.now();
    const attempts = (previous?.attempts ?? 0) + 1;
    const firstFailedAt = previous?.firstFailedAt ?? now;
    const quarantined = attempts >= MATRIX_LIMITS.quarantineAttempts && now - firstFailedAt >= MATRIX_LIMITS.quarantineWindowMs;
    this.entries.set(eventId, { attempts, firstFailedAt, quarantined });
    const lastError = String((error as Error)?.message ?? error).slice(0, 500);
    const values = { attempts, lastFailedAt: new Date(now), quarantined, lastError };
    try {
      await this.db
        .insert(matrixDeadLetters)
        .values({ connectionId: this.connectionId, eventId, roomId, firstFailedAt: new Date(firstFailedAt), ...values })
        .onConflictDoUpdate({ target: [matrixDeadLetters.connectionId, matrixDeadLetters.eventId], set: values });
    } catch (persistError) {
      // Memory already decided; losing the row only loses the count at the next restart.
      this.log.error({ eventId, err: { message: (persistError as Error).message } }, "matrix dead letter not saved");
    }
    if (quarantined) this.log.error({ eventId, attempts }, "matrix event quarantined; it no longer holds the sync cursor");
    return quarantined;
  }

  /** The event went through after failing: its tracking is forgotten. Costs nothing for events that never failed. */
  async clear(eventId: string | undefined): Promise<void> {
    if (!eventId) return;
    const entry = this.entries.get(eventId);
    if (!entry || entry.quarantined) return;
    this.entries.delete(eventId);
    await this.db
      .delete(matrixDeadLetters)
      .where(and(eq(matrixDeadLetters.connectionId, this.connectionId), eq(matrixDeadLetters.eventId, eventId)))
      .catch((error: Error) => this.log.warn({ eventId, err: { message: error.message } }, "matrix dead letter not cleared"));
  }
}
