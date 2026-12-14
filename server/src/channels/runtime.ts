// Runs the connections of one app instance: starts and stops drivers, hands each connection its ChannelHost,
// keeps the pairing QR in memory. Connections start side by side at boot, with backoff on failure, and stop on
// shutdown without logging out.
import type { ConnectionChannel } from "@philotes/shared";
import { asc, eq, getTableColumns, inArray } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Db } from "../db/client.js";
import { connections } from "../db/schema.js";
import { AppError, notFound } from "../lib/errors.js";
import { publish } from "../lib/events.js";
import { storeMedia, type MediaConfig } from "../lib/media.js";
import type { SecretBox } from "../lib/secretBox.js";
import * as inbound from "../modules/conversations/inbound.js";
import { getDriver, listDrivers } from "./registry.js";
import type { ChannelDriver, ChannelHost, ConnectionRow } from "./types.js";

const RETRY_BASE_MS = 15_000;
const RETRY_MAX_MS = 5 * 60_000;

/** How long the server waits for a driver: a send (then stored as uncertain) and a stop at shutdown. Tests lower them. */
export const CHANNEL_LIMITS = { sendMs: 60_000, stopMs: 15_000 };

/** Rejects with `message` when `promise` has not settled within `ms` (the promise itself keeps running). */
export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export type ChannelRuntimeOptions = {
  db: Db;
  log: FastifyBaseLogger;
  secrets: SecretBox;
  media: MediaConfig;
  /** The demo channel is offered only when this is true. */
  enableDemo: boolean;
};

const { secret, ...rowColumns } = getTableColumns(connections);
void secret;

export class ChannelRuntime {
  private readonly qr = new Map<string, string>();
  private readonly running = new Map<string, ChannelDriver>();
  private readonly retries = new Map<string, NodeJS.Timeout>();
  /** Starts on their way (driver.start not back yet), so removing a connector can undo them. */
  private readonly starting = new Map<string, { channel: string; done: Promise<void> }>();
  /** Bumped by every stop: a start that resolves after a stop sees it and undoes itself. */
  private readonly generation = new Map<string, number>();
  /** Shutdown began: nothing starts any more. */
  private stopping = false;
  /** Shutdown finished stopping the drivers: host calls are refused. */
  private closed = false;

  constructor(private readonly options: ChannelRuntimeOptions) {}

  /** The driver of a channel, when this installation offers it (a driver with an unavailableReason is not offered). */
  driverFor(channel: string): ChannelDriver | undefined {
    if (channel === "demo" && !this.options.enableDemo) return undefined;
    const driver = getDriver(channel);
    return driver?.unavailableReason ? undefined : driver;
  }

  /** Every registered channel except the disabled demo; unavailable ones are listed so the screens can say why. */
  channels(): ConnectionChannel[] {
    return listDrivers()
      .filter((d) => d.channel !== "demo" || this.options.enableDemo)
      .map((d) => ({
        channel: d.channel,
        capabilities: d.capabilities,
        available: !d.unavailableReason,
        unavailableReason: d.unavailableReason ?? null,
        userSearch: typeof d.searchUsers === "function",
      }));
  }

  /** The connection's driver started and was not stopped since. */
  isRunning(connectionId: string): boolean {
    return this.running.has(connectionId);
  }

  qrOf(connectionId: string): string | null {
    return this.qr.get(connectionId) ?? null;
  }

  async start(connectionId: string): Promise<void> {
    const row = await this.row(connectionId);
    if (!row) throw notFound("Connection");
    const driver = this.driverFor(row.channel);
    if (!driver) throw new AppError(409, "CHANNEL_UNAVAILABLE", "This channel is not available in this installation");
    this.cancelRetry(connectionId);
    const generation = this.generation.get(connectionId) ?? 0;
    const starting = (async () => {
      await driver.start(row, this.host(row.id));
      // Stopped while starting (POST /stop, shutdown, its connector removed): undo this start instead of registering it.
      if (this.stopping || (this.generation.get(connectionId) ?? 0) !== generation) {
        await driver.stop(connectionId, { logout: false });
        return;
      }
      this.running.set(row.id, driver);
    })();
    const pending = { channel: row.channel, done: starting.catch(() => undefined) };
    this.starting.set(connectionId, pending);
    try {
      await starting;
    } finally {
      if (this.starting.get(connectionId) === pending) this.starting.delete(connectionId);
    }
  }

  /** Stops a connection; `logout` also forgets the pairing on the channel's side. */
  async stop(connectionId: string, channel: string, logout: boolean): Promise<void> {
    this.generation.set(connectionId, (this.generation.get(connectionId) ?? 0) + 1);
    this.cancelRetry(connectionId);
    this.qr.delete(connectionId);
    const driver = this.running.get(connectionId) ?? this.driverFor(channel);
    this.running.delete(connectionId);
    await driver?.stop(connectionId, { logout });
  }

  /** Stops the running connections of one channel without logging out (its connector is being removed). */
  async stopChannel(channel: string): Promise<void> {
    // A start still on its way would register the connection after its driver is gone: it is told to undo itself.
    const pending = [...this.starting].filter(([, start]) => start.channel === channel);
    for (const [id] of pending) this.generation.set(id, (this.generation.get(id) ?? 0) + 1);
    await withTimeout(Promise.all(pending.map(([, start]) => start.done)), CHANNEL_LIMITS.stopMs, "start did not end").catch((error: Error) =>
      this.options.log.warn({ channel, err: { message: error.message } }, "a connection was still starting"),
    );
    const ids = [...this.running].filter(([, driver]) => driver.channel === channel).map(([id]) => id);
    await Promise.all(
      ids.map((id) =>
        withTimeout(this.stop(id, channel, false), CHANNEL_LIMITS.stopMs, "stop timed out").catch((error: Error) =>
          this.options.log.warn({ connectionId: id, err: { message: error.message } }, "connection did not stop cleanly"),
        ),
      ),
    );
    if (!ids.length) return;
    // Still enabled: they start again when the connector is installed again (startAll).
    await this.options.db.update(connections).set({ status: "disconnected", statusDetail: null }).where(inArray(connections.id, ids));
    for (const id of ids) publish({ type: "connection", id });
  }

  /** Boot: enabled connections start side by side, so one that hangs delays no other; a failure is retried with backoff (15 s doubling to 5 min). */
  async startAll(): Promise<void> {
    const rows = await this.options.db
      .select({ id: connections.id })
      .from(connections)
      .where(eq(connections.enabled, true))
      .orderBy(asc(connections.createdAt));
    await Promise.all(rows.map(({ id }) => this.startWithRetry(id, 0)));
  }

  /**
   * Shutdown: stops every running connection without logging out, in parallel, each stop limited in time. Host
   * calls keep working until the stops end, so a driver can drain its queue and save its credentials.
   */
  async stopAll(): Promise<void> {
    this.stopping = true;
    for (const timer of this.retries.values()) clearTimeout(timer);
    this.retries.clear();
    await Promise.all(
      [...this.running].map(([id, driver]) =>
        withTimeout(driver.stop(id, { logout: false }), CHANNEL_LIMITS.stopMs, "stop timed out").catch((error: Error) =>
          this.options.log.warn({ connectionId: id, err: { message: error.message } }, "connection did not stop cleanly"),
        ),
      ),
    );
    this.closed = true;
    this.running.clear();
    this.qr.clear();
  }

  /** Never rejects: it runs from timers and from startAll, where a rejection would end the process or the loop. */
  private async startWithRetry(connectionId: string, attempt: number): Promise<void> {
    if (this.stopping) return;
    let channel: string | undefined;
    try {
      const row = await this.row(connectionId);
      // It may have been stopped, disabled or deleted while waiting for the retry.
      if (!row?.enabled || this.running.has(connectionId)) return;
      channel = row.channel;
      await this.start(connectionId);
    } catch (error) {
      if (this.stopping) return;
      const retryInMs = Math.min(RETRY_BASE_MS * 2 ** attempt, RETRY_MAX_MS);
      this.options.log.warn({ connectionId, channel, err: { message: (error as Error).message }, retryInMs }, "connection failed to start");
      // The database itself may be what failed.
      await this.options.db
        .update(connections)
        .set({ status: "error" })
        .where(eq(connections.id, connectionId))
        .catch(() => undefined);
      publish({ type: "connection", id: connectionId });
      const timer = setTimeout(() => {
        this.retries.delete(connectionId);
        this.startWithRetry(connectionId, attempt + 1).catch((e: Error) => this.options.log.error({ connectionId, err: { message: e.message } }, "connection retry failed"));
      }, retryInMs);
      timer.unref();
      this.retries.set(connectionId, timer);
    }
  }

  private cancelRetry(connectionId: string): void {
    clearTimeout(this.retries.get(connectionId));
    this.retries.delete(connectionId);
  }

  private async row(connectionId: string): Promise<ConnectionRow | undefined> {
    const [row] = await this.options.db.select(rowColumns).from(connections).where(eq(connections.id, connectionId));
    return row;
  }

  /** The only way a driver touches the application. */
  private host(connectionId: string): ChannelHost {
    const { db, secrets, media } = this.options;
    const open = () => {
      if (this.closed) throw new Error("The server is shutting down");
    };
    const byId = eq(connections.id, connectionId);
    const logger = this.options.log.child({ connectionId });
    return {
      connectionId,
      db,
      logger,
      receiveMessage: async (message) => (open(), inbound.receiveMessage(db, connectionId, message)),
      updateAck: async (ref, ack) => (open(), inbound.updateAck(db, connectionId, ref, ack)),
      applyEdit: async (ref, body, editedAt) => {
        open();
        if ((await inbound.applyEdit(db, connectionId, ref, body, editedAt)) === "ignored") logger.debug({ chatId: ref.chatId, messageId: ref.id }, "edit by someone other than the author ignored");
      },
      applyDelete: async (ref) => {
        open();
        if ((await inbound.applyDelete(db, connectionId, ref)) === "ignored") logger.debug({ chatId: ref.chatId, messageId: ref.id }, "delete by someone other than the author ignored");
      },
      upsertIdentity: async (party) => {
        open();
        const identity = await inbound.resolveIdentity(db, connectionId, party);
        return { identityId: identity.id, personId: identity.personId, metadata: identity.metadata };
      },
      updateAckThrough: async (chatId, ack, throughId) => (open(), inbound.updateAckThrough(db, connectionId, chatId, ack, throughId)),
      loginChanged: () => publish({ type: "connection", id: connectionId }),
      setStatus: async (status, detail, opts) => {
        open();
        if (status === "pairing" && opts?.qr) this.qr.set(connectionId, opts.qr);
        else if (status !== "pairing") this.qr.delete(connectionId);
        const selfExternalId = opts?.selfExternalId === undefined ? {} : { selfExternalId: opts.selfExternalId };
        // Logged out or out of QR codes: the next boot must not start it again by itself.
        if (opts?.disable) this.cancelRetry(connectionId);
        await db
          .update(connections)
          .set({ status, statusDetail: detail ?? null, ...selfExternalId, ...(opts?.disable && { enabled: false }) })
          .where(byId);
        publish({ type: "connection", id: connectionId });
      },
      saveSecret: async (value) => {
        open();
        await db.update(connections).set({ secret: value === null ? null : secrets.seal(value) }).where(byId);
      },
      loadSecret: async () => {
        open();
        const [row] = await db.select({ secret: connections.secret }).from(connections).where(byId);
        return row?.secret ? secrets.open(row.secret) : null;
      },
      saveCursor: async (cursor) => {
        open();
        await db.update(connections).set({ syncCursor: cursor }).where(byId);
      },
      storeMedia: async (stream, meta) => {
        open();
        const identity = await inbound.resolveIdentity(db, connectionId, { externalId: meta.chatId });
        return storeMedia(db, media, await inbound.resolveConversation(db, identity), stream, meta);
      },
    };
  }
}
