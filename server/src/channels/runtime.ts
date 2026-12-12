// Runs the connections of one app instance: starts and stops drivers, hands each connection its ChannelHost,
// keeps the pairing QR in memory. Connections start one after another at boot, with backoff on failure, and
// stop on shutdown without logging out.
import type { ConnectionChannel } from "@philotes/shared";
import { asc, eq, getTableColumns } from "drizzle-orm";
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
  private closed = false;

  constructor(private readonly options: ChannelRuntimeOptions) {}

  /** The driver of a channel, when this installation offers it. */
  driverFor(channel: string): ChannelDriver | undefined {
    if (channel === "demo" && !this.options.enableDemo) return undefined;
    return getDriver(channel);
  }

  channels(): ConnectionChannel[] {
    return listDrivers()
      .filter((d) => this.driverFor(d.channel))
      .map((d) => ({ channel: d.channel, capabilities: d.capabilities }));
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
    await driver.start(row, this.host(row.id));
    this.running.set(row.id, driver);
  }

  /** Stops a connection; `logout` also forgets the pairing on the channel's side. */
  async stop(connectionId: string, channel: string, logout: boolean): Promise<void> {
    this.cancelRetry(connectionId);
    this.qr.delete(connectionId);
    const driver = this.running.get(connectionId) ?? this.driverFor(channel);
    this.running.delete(connectionId);
    await driver?.stop(connectionId, { logout });
  }

  /** Boot: enabled connections start one after another; a failure is retried with backoff (15 s doubling to 5 min). */
  async startAll(): Promise<void> {
    const rows = await this.options.db
      .select({ id: connections.id })
      .from(connections)
      .where(eq(connections.enabled, true))
      .orderBy(asc(connections.createdAt));
    for (const { id } of rows) await this.startWithRetry(id, 0);
  }

  /** Shutdown: stops every running connection without logging out. */
  async stopAll(): Promise<void> {
    this.closed = true;
    for (const timer of this.retries.values()) clearTimeout(timer);
    this.retries.clear();
    for (const [id, driver] of this.running) {
      await driver.stop(id, { logout: false }).catch((error: Error) => this.options.log.warn({ connectionId: id, err: { message: error.message } }, "connection did not stop cleanly"));
    }
    this.running.clear();
    this.qr.clear();
  }

  private async startWithRetry(connectionId: string, attempt: number): Promise<void> {
    if (this.closed) return;
    const row = await this.row(connectionId);
    // It may have been stopped, disabled or deleted while waiting for the retry.
    if (!row?.enabled || this.running.has(connectionId)) return;
    try {
      await this.start(connectionId);
    } catch (error) {
      if (this.closed) return;
      const retryInMs = Math.min(RETRY_BASE_MS * 2 ** attempt, RETRY_MAX_MS);
      this.options.log.warn({ connectionId, channel: row.channel, err: { message: (error as Error).message }, retryInMs }, "connection failed to start");
      await this.options.db.update(connections).set({ status: "error" }).where(eq(connections.id, connectionId));
      publish({ type: "connection", id: connectionId });
      const timer = setTimeout(() => {
        this.retries.delete(connectionId);
        void this.startWithRetry(connectionId, attempt + 1);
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
    return {
      connectionId,
      db,
      logger: this.options.log.child({ connectionId }),
      receiveMessage: async (message) => (open(), inbound.receiveMessage(db, connectionId, message)),
      updateAck: async (ref, ack) => (open(), inbound.updateAck(db, connectionId, ref, ack)),
      applyEdit: async (ref, body, editedAt) => (open(), inbound.applyEdit(db, connectionId, ref, body, editedAt)),
      applyDelete: async (ref) => (open(), inbound.applyDelete(db, connectionId, ref)),
      upsertIdentity: async (party) => {
        open();
        const identity = await inbound.resolveIdentity(db, connectionId, party);
        return { identityId: identity.id, personId: identity.personId };
      },
      setStatus: async (status, detail, opts) => {
        open();
        if (status === "pairing" && opts?.qr) this.qr.set(connectionId, opts.qr);
        else if (status !== "pairing") this.qr.delete(connectionId);
        const selfExternalId = opts?.selfExternalId === undefined ? {} : { selfExternalId: opts.selfExternalId };
        await db.update(connections).set({ status, statusDetail: detail ?? null, ...selfExternalId }).where(byId);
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
