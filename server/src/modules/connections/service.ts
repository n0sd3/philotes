// Connections: accounts on a channel. Status changes come from the drivers (host.setStatus); the sealed secret
// never leaves the server.
import type { Connection, ConnectionCreateInput, ConnectionDetail, ConnectionList, ConnectionUpdateInput } from "@philotes/shared";
import { asc, eq } from "drizzle-orm";
import type { ChannelRuntime } from "../../channels/runtime.js";
import type { Db } from "../../db/client.js";
import { connections, conversations } from "../../db/schema.js";
import { AppError, notFound } from "../../lib/errors.js";
import { publish } from "../../lib/events.js";
import { removeConversationMedia, type MediaConfig } from "../../lib/media.js";

type Row = typeof connections.$inferSelect;

function toConnection(row: Row, runtime: ChannelRuntime): Connection {
  return {
    id: row.id,
    channel: row.channel,
    name: row.name,
    status: row.status as Connection["status"],
    statusDetail: row.statusDetail,
    enabled: row.enabled,
    config: row.config,
    selfExternalId: row.selfExternalId,
    hasSecret: row.secret !== null,
    available: !!runtime.driverFor(row.channel),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function row(db: Db, id: string): Promise<Row> {
  const [found] = await db.select().from(connections).where(eq(connections.id, id));
  if (!found) throw notFound("Connection");
  return found;
}

const refused = (error: unknown) => new AppError(502, "CHANNEL_REFUSED", "The channel refused the action", { reason: (error as Error).message });

export async function listConnections(db: Db, runtime: ChannelRuntime): Promise<ConnectionList> {
  const rows = await db.select().from(connections).orderBy(asc(connections.createdAt));
  return { items: rows.map((r) => toConnection(r, runtime)), channels: runtime.channels() };
}

export async function getConnection(db: Db, runtime: ChannelRuntime, id: string): Promise<ConnectionDetail> {
  const found = await row(db, id);
  return { ...toConnection(found, runtime), qr: found.status === "pairing" ? runtime.qrOf(id) : null };
}

/** Created stopped; POST /start pairs or connects it. */
export async function createConnection(db: Db, runtime: ChannelRuntime, input: ConnectionCreateInput): Promise<Connection> {
  if (!runtime.driverFor(input.channel)) throw new AppError(409, "CHANNEL_UNAVAILABLE", "This channel is not available in this installation");
  const [created] = await db
    .insert(connections)
    .values({ channel: input.channel, name: input.name, config: input.config ?? {}, enabled: false })
    .returning();
  return toConnection(created!, runtime);
}

export async function updateConnection(db: Db, runtime: ChannelRuntime, id: string, input: ConnectionUpdateInput): Promise<Connection> {
  const found = await row(db, id);
  if (Object.keys(input).length === 0) return toConnection(found, runtime);
  const [updated] = await db.update(connections).set(input).where(eq(connections.id, id)).returning();
  publish({ type: "connection", id });
  return toConnection(updated!, runtime);
}

/** Logs out on the channel (best effort), then removes the connection with its conversations, messages and files. */
export async function deleteConnection(db: Db, runtime: ChannelRuntime, media: MediaConfig, id: string): Promise<void> {
  const found = await row(db, id);
  await runtime.stop(id, found.channel, true).catch(() => undefined);
  const gone = await db.select({ id: conversations.id }).from(conversations).where(eq(conversations.connectionId, id));
  await db.delete(connections).where(eq(connections.id, id));
  await removeConversationMedia(media, gone.map((c) => c.id));
  publish({ type: "connection", id });
}

export async function startConnection(db: Db, runtime: ChannelRuntime, id: string): Promise<ConnectionDetail> {
  await row(db, id);
  await db.update(connections).set({ enabled: true }).where(eq(connections.id, id));
  try {
    await runtime.start(id);
  } catch (error) {
    if (error instanceof AppError) throw error;
    await db.update(connections).set({ status: "error" }).where(eq(connections.id, id));
    publish({ type: "connection", id });
    throw refused(error);
  }
  return getConnection(db, runtime, id);
}

/** Stops without logging out: the pairing survives and /start reconnects. */
export async function stopConnection(db: Db, runtime: ChannelRuntime, id: string): Promise<ConnectionDetail> {
  const found = await row(db, id);
  await runtime.stop(id, found.channel, false).catch(() => undefined);
  await db.update(connections).set({ enabled: false, status: "disconnected", statusDetail: null }).where(eq(connections.id, id));
  publish({ type: "connection", id });
  return getConnection(db, runtime, id);
}

/** Forgets the pairing: the next /start pairs again. */
export async function logoutConnection(db: Db, runtime: ChannelRuntime, id: string): Promise<ConnectionDetail> {
  const found = await row(db, id);
  await runtime.stop(id, found.channel, true).catch(() => undefined);
  await db
    .update(connections)
    .set({ enabled: false, status: "disconnected", statusDetail: null, secret: null, syncCursor: null, selfExternalId: null })
    .where(eq(connections.id, id));
  publish({ type: "connection", id });
  return getConnection(db, runtime, id);
}

export async function requestPairingCode(db: Db, runtime: ChannelRuntime, id: string, phone: string): Promise<{ code: string }> {
  const found = await row(db, id);
  const driver = runtime.driverFor(found.channel);
  if (!driver) throw new AppError(409, "CHANNEL_UNAVAILABLE", "This channel is not available in this installation");
  if (!driver.requestPairingCode) throw new AppError(409, "CHANNEL_UNSUPPORTED", "This channel does not support this action");
  try {
    return { code: await driver.requestPairingCode(id, phone) };
  } catch (error) {
    throw refused(error);
  }
}
