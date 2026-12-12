// What the owner does in a conversation: send, edit, delete, react, star, archive, block, mute, read, link a
// person, start a conversation. The channel is called first wherever the channel must agree.
import {
  type Conversation,
  type ConversationStartInput,
  type ConversationUpdateInput,
  MESSAGE_ACK,
  type Message,
  type MessageKind,
} from "@philotes/shared";
import { and, asc, desc, eq, isNull, like, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { CHANNEL_LIMITS, type ChannelRuntime, withTimeout } from "../../channels/runtime.js";
import { ChannelRejectedError, type ChannelDriver, type OutgoingMedia, type SendTarget, type SentMessage } from "../../channels/types.js";
import { connections, conversations, identities, messages, personContactPoints } from "../../db/schema.js";
import { AppError, notFound, validationError } from "../../lib/errors.js";
import { publish } from "../../lib/events.js";
import { phoneDigits } from "../../lib/phone.js";
import { normalizeForSearch } from "../../lib/text.js";
import { assertPersonActive, type PeopleDb } from "../people/service.js";
import { adoptChannelId, applyReaction, markDeleted, recordEdit, resolveConversation, resolveIdentity, touchLastMessageAt } from "./inbound.js";
import { getConversation, getMessage } from "./queries.js";

/** Same window as the WhatsApp servers; other channels may refuse earlier (the driver decides). */
export const EDIT_WINDOW_MS = 20 * 60 * 1000;

const LOCAL_PREFIX = "local:";

export type ConversationContext = { conversationId: string; blocked: boolean; channel: string; identityId: string; target: SendTarget };

export async function loadContext(db: PeopleDb, conversationId: string): Promise<ConversationContext> {
  const [row] = await db
    .select({
      blockedAt: conversations.blockedAt,
      connectionId: conversations.connectionId,
      channel: connections.channel,
      identityId: identities.id,
      externalId: identities.externalId,
      isGroup: identities.isGroup,
    })
    .from(conversations)
    .innerJoin(identities, eq(identities.id, conversations.identityId))
    .innerJoin(connections, eq(connections.id, conversations.connectionId))
    .where(eq(conversations.id, conversationId));
  if (!row) throw notFound("Conversation");
  return {
    conversationId,
    blocked: !!row.blockedAt,
    channel: row.channel,
    identityId: row.identityId,
    target: { connectionId: row.connectionId, conversationId, chatId: row.externalId, isGroup: row.isGroup },
  };
}

const unavailable = () => new AppError(409, "CHANNEL_UNAVAILABLE", "This channel is not available in this installation");
const unsupported = () => new AppError(409, "CHANNEL_UNSUPPORTED", "This channel does not support this action");
const notAllowed = () => new AppError(409, "MESSAGE_ACTION_NOT_ALLOWED", "This message does not allow this action");

/** The channel refused, or could not be reached: nothing was saved. */
async function onChannel<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw new AppError(502, "CHANNEL_REFUSED", "The channel refused the action", { reason: (error as Error).message });
  }
}

/** The driver of the conversation's channel; 409 when it is not loaded or lacks the method. */
export function driverOf(runtime: ChannelRuntime, ctx: ConversationContext, method?: keyof ChannelDriver): ChannelDriver {
  const driver = runtime.driverFor(ctx.channel);
  if (!driver) throw unavailable();
  if (method && typeof driver[method] !== "function") throw unsupported();
  return driver;
}

export type OutgoingDraft = {
  clientId: string;
  body: string | null;
  quotedId?: string;
  media?: OutgoingMedia & { mediaId: string };
};

/**
 * Sends a text or a stored file. The row is written with ack 0 before the driver is called; repeating a clientId
 * returns the stored message instead of sending again. A ChannelRejectedError stores ack -1; any other driver
 * error, or no answer within CHANNEL_LIMITS.sendMs, may have happened after the channel accepted the message and
 * is stored as uncertain (never retried).
 */
export async function sendMessage(
  db: PeopleDb,
  runtime: ChannelRuntime,
  ctx: ConversationContext,
  draft: OutgoingDraft,
): Promise<{ message: Message; created: boolean }> {
  const repeated = await findByClientId(db, ctx.conversationId, draft.clientId);
  if (repeated) return { message: repeated, created: false };
  if (ctx.blocked) throw new AppError(409, "CONVERSATION_BLOCKED", "Unblock the conversation to send messages");
  const driver = driverOf(runtime, ctx, draft.media ? "sendMedia" : "sendText");

  const localId = LOCAL_PREFIX + draft.clientId;
  const sentAt = new Date();
  const kind: MessageKind = draft.media?.kind ?? "text";
  const inserted = await db
    .insert(messages)
    .values({
      conversationId: ctx.conversationId,
      id: localId,
      clientId: draft.clientId,
      fromMe: true,
      kind,
      body: draft.body,
      ack: MESSAGE_ACK.pending,
      quotedId: draft.quotedId ?? null,
      mediaId: draft.media?.mediaId ?? null,
      sentAt,
      searchText: normalizeForSearch(draft.body),
    })
    .onConflictDoNothing()
    .returning({ id: messages.id });
  if (inserted.length === 0) {
    // A concurrent request with the same clientId won the insert.
    const stored = await findByClientId(db, ctx.conversationId, draft.clientId);
    if (stored) return { message: stored, created: false };
    throw validationError("clientId", "This clientId was already used");
  }
  await touchLastMessageAt(db, ctx.conversationId, sentAt);
  publish({ type: "message", conversationId: ctx.conversationId, id: localId });

  let id = localId;
  try {
    const opts = { quotedId: draft.quotedId, clientId: draft.clientId };
    const sent: SentMessage = await withTimeout(
      draft.media ? driver.sendMedia!(ctx.target, draft.media, { ...opts, caption: draft.body ?? undefined }) : driver.sendText(ctx.target, draft.body ?? "", opts),
      CHANNEL_LIMITS.sendMs,
      "The channel did not answer in time",
    );
    id = await adoptChannelId(db, ctx.conversationId, localId, sent.id, Math.max(sent.ack ?? MESSAGE_ACK.sent, MESSAGE_ACK.sent), sent.raw);
  } catch (error) {
    const message = (error as Error).message || "Send failed";
    const failed = error instanceof ChannelRejectedError;
    const local = and(eq(messages.conversationId, ctx.conversationId), eq(messages.id, localId));
    await db
      .update(messages)
      .set(failed ? { ack: MESSAGE_ACK.failed, error: { message } } : { error: { message, uncertain: true } })
      .where(failed ? and(local, eq(messages.ack, MESSAGE_ACK.pending)) : local);
  }
  publish({ type: "message", conversationId: ctx.conversationId, id });
  // By clientId: the channel's echo may have given the row its channel id meanwhile.
  return { message: (await findByClientId(db, ctx.conversationId, draft.clientId))!, created: true };
}

/**
 * Boot, before requests are accepted: a send whose answer was lost when the server stopped (ack 0, provisional
 * id, no error) would show as pending forever; it is marked uncertain like any other unknown outcome.
 */
export async function markInterruptedSends(db: PeopleDb): Promise<number> {
  const rows = await db
    .update(messages)
    .set({ error: { message: "The server stopped before the channel answered", uncertain: true } })
    .where(
      and(
        eq(messages.fromMe, true),
        eq(messages.ack, MESSAGE_ACK.pending),
        like(messages.id, `${LOCAL_PREFIX}%`),
        isNull(messages.error),
        sql`${messages.kind} <> 'reaction'`,
      ),
    )
    .returning({ conversationId: messages.conversationId, id: messages.id });
  return rows.length;
}

/** The message already sent with this clientId, if any. */
export async function findByClientId(db: PeopleDb, conversationId: string, clientId: string): Promise<Message | null> {
  const [row] = await db.select({ conversationId: messages.conversationId, id: messages.id }).from(messages).where(eq(messages.clientId, clientId));
  if (!row) return null;
  if (row.conversationId !== conversationId) throw validationError("clientId", "This clientId belongs to another conversation");
  return getMessage(db, conversationId, row.id);
}

async function messageRow(db: PeopleDb, conversationId: string, messageId: string) {
  const [row] = await db
    .select()
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), eq(messages.id, messageId)));
  if (!row || row.kind === "reaction") throw notFound("Message");
  return row;
}

/** Was the message taken by the channel (it has the channel's id)? */
const onChannelSide = (row: typeof messages.$inferSelect) => !row.id.startsWith(LOCAL_PREFIX) && row.ack >= MESSAGE_ACK.sent;

export async function editMessage(db: PeopleDb, runtime: ChannelRuntime, ctx: ConversationContext, messageId: string, body: string): Promise<Message> {
  const row = await messageRow(db, ctx.conversationId, messageId);
  if (!row.fromMe || row.isDeleted || row.body === null || !onChannelSide(row)) throw notAllowed();
  if (row.body === body) return getMessage(db, ctx.conversationId, messageId);
  if (Date.now() - row.sentAt.getTime() > EDIT_WINDOW_MS) throw new AppError(409, "EDIT_WINDOW_EXPIRED", "Messages can be edited for 20 minutes");
  const driver = driverOf(runtime, ctx, "editMessage");
  await onChannel(() => driver.editMessage!(ctx.target, messageId, body));
  if (await recordEdit(db, ctx.conversationId, messageId, body)) publish({ type: "message", conversationId: ctx.conversationId, id: messageId });
  return getMessage(db, ctx.conversationId, messageId);
}

/**
 * Deletes for everyone; the text and file reference are dropped only after the channel accepted. A provisional
 * row is removed locally only when it certainly was not sent (ack -1): a pending or uncertain one may be on the
 * channel already, and deleting it here would hide a delivered message, so it is refused.
 */
export async function deleteMessage(db: PeopleDb, runtime: ChannelRuntime, ctx: ConversationContext, messageId: string): Promise<void> {
  const row = await messageRow(db, ctx.conversationId, messageId);
  if (row.isDeleted) return;
  if (!row.fromMe) throw notAllowed();
  if (row.id.startsWith(LOCAL_PREFIX)) {
    if (row.ack !== MESSAGE_ACK.failed) throw notAllowed();
  } else {
    const driver = driverOf(runtime, ctx, "deleteMessage");
    await onChannel(() => driver.deleteMessage!(ctx.target, messageId));
  }
  if (await markDeleted(db, ctx.conversationId, messageId)) publish({ type: "message", conversationId: ctx.conversationId, id: messageId });
}

/** The owner's reaction; an empty emoji removes it. */
export async function reactToMessage(db: PeopleDb, runtime: ChannelRuntime, ctx: ConversationContext, messageId: string, emoji: string): Promise<Message> {
  const row = await messageRow(db, ctx.conversationId, messageId);
  if (row.isDeleted || row.id.startsWith(LOCAL_PREFIX)) throw notAllowed();
  if (ctx.blocked) throw new AppError(409, "CONVERSATION_BLOCKED", "Unblock the conversation to send messages");
  const driver = driverOf(runtime, ctx, "sendReaction");
  await onChannel(() => driver.sendReaction!(ctx.target, messageId, emoji));
  await applyReaction(db, {
    conversationId: ctx.conversationId,
    id: `${LOCAL_PREFIX}reaction:${randomUUID()}`,
    targetId: messageId,
    fromMe: true,
    authorId: null,
    emoji,
    sentAt: new Date(),
  });
  publish({ type: "message", conversationId: ctx.conversationId, id: messageId });
  return getMessage(db, ctx.conversationId, messageId);
}

export async function starMessage(db: PeopleDb, conversationId: string, messageId: string, starred: boolean): Promise<Message> {
  await messageRow(db, conversationId, messageId);
  await db
    .update(messages)
    .set({ isStarred: starred })
    .where(and(eq(messages.conversationId, conversationId), eq(messages.id, messageId)));
  publish({ type: "message", conversationId, id: messageId });
  return getMessage(db, conversationId, messageId);
}

/** Archive and mute are local; block asks the channel first (when it can block) and saves nothing if it refuses. */
export async function updateConversation(db: PeopleDb, runtime: ChannelRuntime, conversationId: string, input: ConversationUpdateInput): Promise<Conversation> {
  const ctx = await loadContext(db, conversationId);
  const patch: Partial<typeof conversations.$inferInsert> = {};
  if (input.archived !== undefined) patch.archivedAt = input.archived ? new Date() : null;
  if (input.mutedUntil !== undefined) patch.mutedUntil = input.mutedUntil === null ? null : new Date(input.mutedUntil);
  if (input.blocked !== undefined && input.blocked !== ctx.blocked) {
    // Without its driver the channel cannot be asked; a channel that has no blocking at all blocks locally.
    const driver = driverOf(runtime, ctx);
    if (driver.setBlocked) await onChannel(() => driver.setBlocked!(ctx.target, input.blocked!));
    patch.blockedAt = input.blocked ? new Date() : null;
  }
  if (Object.keys(patch).length > 0) {
    await db.update(conversations).set(patch).where(eq(conversations.id, conversationId));
    publish({ type: "conversation", id: conversationId });
  }
  return getConversation(db, conversationId);
}

/** Opening a conversation: everything up to now is read. Nothing is sent to the channel. */
export async function markConversationRead(db: PeopleDb, conversationId: string): Promise<Conversation> {
  // The database clock, the same one that stamps messages.created_at (arrival), which unread compares with.
  const now = sql`now()`;
  const rows = await db.update(conversations).set({ clearedAt: now, viewedAt: now }).where(eq(conversations.id, conversationId)).returning({ id: conversations.id });
  if (rows.length === 0) throw notFound("Conversation");
  publish({ type: "conversation", id: conversationId });
  return getConversation(db, conversationId);
}

export async function linkPerson(db: PeopleDb, conversationId: string, personId: string | null): Promise<Conversation> {
  const ctx = await loadContext(db, conversationId);
  if (personId) await assertPersonActive(db, personId);
  await db.update(identities).set({ personId }).where(eq(identities.id, ctx.identityId));
  publish({ type: "conversation", id: conversationId });
  return getConversation(db, conversationId);
}

const looksLikePhone = (address: string) => /^\+?[\d\s().-]{6,}$/.test(address);

/** Finds or creates the conversation for a person's phone or a typed address on a connection. */
export async function startConversation(db: PeopleDb, runtime: ChannelRuntime, input: ConversationStartInput): Promise<Conversation> {
  const [connection] = await db.select({ id: connections.id, channel: connections.channel }).from(connections).where(eq(connections.id, input.connectionId));
  if (!connection) throw notFound("Connection");
  const driver = runtime.driverFor(connection.channel);
  if (!driver) throw unavailable();

  let addresses = input.address ? [input.address] : [];
  if (input.personId) {
    await assertPersonActive(db, input.personId);
    const phones = await db
      .select({ value: personContactPoints.value })
      .from(personContactPoints)
      .where(and(eq(personContactPoints.personId, input.personId), eq(personContactPoints.kind, "phone")))
      .orderBy(desc(personContactPoints.isPrimary), asc(personContactPoints.position));
    addresses = phones.map((p) => p.value);
    if (addresses.length === 0) throw validationError("personId", "This person has no phone");
  }
  for (const address of addresses) {
    const resolved = driver.resolveAddress
      ? await onChannel(() => driver.resolveAddress!(connection.id, address))
      : looksLikePhone(address)
        ? { externalId: phoneDigits(address)!, phone: address }
        : { externalId: address.trim() };
    if (!resolved) continue;
    const identity = await resolveIdentity(db, connection.id, resolved);
    if (input.personId && !identity.personId) await db.update(identities).set({ personId: input.personId }).where(eq(identities.id, identity.id));
    const conversationId = await resolveConversation(db, identity);
    publish({ type: "conversation", id: conversationId });
    return getConversation(db, conversationId);
  }
  throw validationError(input.personId ? "personId" : "address", "Not reachable on this channel");
}
