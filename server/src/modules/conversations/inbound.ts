// What channels write: identities, conversations and messages, through the ChannelHost (channels/host.ts) and
// the send service. Every lookup of a message is scoped by conversation: channel ids repeat across them.
import { and, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { MESSAGE_ACK, type MessageKind } from "@philotes/shared";
import type { AuthoredMessageRef, InboundMessage, InboundParty, MessageRef } from "../../channels/types.js";
import { conversations, identities, messageEdits, messages, people, personContactPoints } from "../../db/schema.js";
import { isUniqueViolation } from "../../lib/errors.js";
import { publish } from "../../lib/events.js";
import { phoneDigits, phoneMatchVariants } from "../../lib/phone.js";
import { normalizeForSearch } from "../../lib/text.js";
import type { PeopleDb } from "../people/service.js";

type Identity = typeof identities.$inferSelect;

/** The only live person whose phone (by digits, Brazilian ninth digit tolerated) or e-mail matches; null when none or several. */
async function personMatching(db: PeopleDb, phone: string | null, email: string | null): Promise<string | null> {
  const matches: SQL[] = [];
  if (phone) {
    matches.push(
      and(
        eq(personContactPoints.kind, "phone"),
        inArray(sql`regexp_replace(${personContactPoints.value}, '\\D', '', 'g')`, phoneMatchVariants(phone)),
      )!,
    );
  }
  if (email) matches.push(and(eq(personContactPoints.kind, "email"), sql`lower(trim(${personContactPoints.value})) = ${email}`)!);
  if (matches.length === 0) return null;
  const rows = await db
    .selectDistinct({ id: people.id })
    .from(people)
    .innerJoin(personContactPoints, eq(personContactPoints.personId, people.id))
    .where(and(isNull(people.deletedAt), or(...matches)))
    .limit(2);
  return rows.length === 1 ? rows[0]!.id : null;
}

const emailOf = (party: InboundParty) => party.email?.trim().toLowerCase() || null;

/**
 * Finds or creates the identity of `party` on a connection. Race-safe: the unique (connection, external id)
 * decides, and the loser of a concurrent insert adopts the winner's row. A person is linked automatically only
 * when the identity is created, or when it gets its first phone/e-mail while unlinked, so an unlink by the
 * owner is never undone by the next message.
 */
export async function resolveIdentity(db: PeopleDb, connectionId: string, party: InboundParty): Promise<Identity> {
  const phone = phoneDigits(party.phone);
  const email = emailOf(party);
  const where = and(eq(identities.connectionId, connectionId), eq(identities.externalId, party.externalId));
  let [identity] = await db.select().from(identities).where(where);
  if (!identity) {
    const personId = party.isGroup ? null : await personMatching(db, phone, email);
    [identity] = await db
      .insert(identities)
      .values({
        connectionId,
        externalId: party.externalId,
        personId,
        displayName: party.displayName || null,
        phone,
        isGroup: party.isGroup ?? false,
        avatarMediaId: party.avatarMediaId ?? null,
        metadata: email || party.metadata ? { ...party.metadata, ...(email && { email }) } : null,
      })
      .onConflictDoNothing({ target: [identities.connectionId, identities.externalId] })
      .returning();
    if (!identity) [identity] = await db.select().from(identities).where(where);
    return identity!;
  }
  const patch: Partial<typeof identities.$inferInsert> = {};
  if (party.displayName && party.displayName !== identity.displayName) patch.displayName = party.displayName;
  if (phone && phone !== identity.phone) patch.phone = phone;
  if (party.avatarMediaId && party.avatarMediaId !== identity.avatarMediaId) patch.avatarMediaId = party.avatarMediaId;
  // An identity first seen without the flag (e.g. through storeMedia) learns it is a group later.
  if (party.isGroup !== undefined && party.isGroup !== identity.isGroup) patch.isGroup = party.isGroup;
  const isGroup = party.isGroup ?? identity.isGroup;
  const storedEmail = typeof identity.metadata?.email === "string" ? identity.metadata.email : null;
  if (party.metadata || (email && email !== storedEmail)) patch.metadata = { ...identity.metadata, ...party.metadata, ...(email && { email }) };
  const firstKey = !identity.phone && !storedEmail && (phone || email);
  if (!identity.personId && !isGroup && firstKey) {
    const personId = await personMatching(db, phone, email);
    if (personId) patch.personId = personId;
  }
  if (Object.keys(patch).length === 0) return identity;
  const [updated] = await db.update(identities).set(patch).where(eq(identities.id, identity.id)).returning();
  return updated ?? identity;
}

/** The conversation of an identity, created when missing; race-safe like resolveIdentity. */
export async function resolveConversation(db: PeopleDb, identity: Pick<Identity, "id" | "connectionId">): Promise<string> {
  const find = () => db.select({ id: conversations.id }).from(conversations).where(eq(conversations.identityId, identity.id));
  const [found] = await find();
  if (found) return found.id;
  const [created] = await db
    .insert(conversations)
    .values({ identityId: identity.id, connectionId: identity.connectionId })
    .onConflictDoNothing({ target: conversations.identityId })
    .returning({ id: conversations.id });
  return created?.id ?? (await find())[0]!.id;
}

/** Conversation of a chat (external id) on a connection, if it exists. */
export async function conversationOfChat(db: PeopleDb, connectionId: string, chatId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .innerJoin(identities, eq(identities.id, conversations.identityId))
    .where(and(eq(identities.connectionId, connectionId), eq(identities.externalId, chatId)));
  return row?.id ?? null;
}

/** Moves `last_message_at` forward only (never for reactions: callers do not call it for them). */
export async function touchLastMessageAt(db: PeopleDb, conversationId: string, at: Date): Promise<void> {
  await db
    .update(conversations)
    .set({ lastMessageAt: at })
    .where(and(eq(conversations.id, conversationId), sql`(${conversations.lastMessageAt} is null or ${conversations.lastMessageAt} < ${at})`));
}

/** Ack moves forward only; a failure (-1) applies only while the channel had not accepted the message (ack 0 or 1). */
export async function moveAck(db: PeopleDb, conversationId: string, messageId: string, ack: number): Promise<boolean> {
  const guard = ack === MESSAGE_ACK.failed ? sql`${messages.ack} in (0, 1)` : sql`${messages.ack} < ${ack}`;
  const rows = await db
    .update(messages)
    .set({ ack })
    .where(and(eq(messages.conversationId, conversationId), eq(messages.id, messageId), guard))
    .returning({ id: messages.id });
  return rows.length > 0;
}

/**
 * Replaces the provisional id (`local:<clientId>`) of a sent message with the channel's id. When the channel's
 * echo already stored that id, the two rows become one: the echo keeps its id and takes the client id.
 */
export async function adoptChannelId(db: PeopleDb, conversationId: string, localId: string, channelId: string, ack: number, raw?: unknown): Promise<string> {
  if (localId === channelId) return channelId;
  const local = and(eq(messages.conversationId, conversationId), eq(messages.id, localId));
  try {
    await db
      .update(messages)
      .set({ id: channelId, ack: sql`greatest(${messages.ack}, ${ack})`, error: null, ...(raw !== undefined && { raw }) })
      .where(local);
  } catch (error) {
    if (!isUniqueViolation(error, "messages_conversation_id_id_pk")) throw error;
    await db.transaction(async (tx) => {
      const [removed] = await tx.delete(messages).where(local).returning();
      if (!removed) return;
      await tx
        .update(messages)
        .set({
          clientId: removed.clientId,
          mediaId: sql`coalesce(${messages.mediaId}, ${removed.mediaId})`,
          quotedId: sql`coalesce(${messages.quotedId}, ${removed.quotedId})`,
          ack: sql`greatest(${messages.ack}, ${ack})`,
          // Our send arrived first: the merged row keeps its place, so a reply in between still sorts below it.
          seq: sql`least(${messages.seq}, ${removed.seq})`,
          error: null,
        })
        .where(and(eq(messages.conversationId, conversationId), eq(messages.id, channelId)));
    });
  }
  return channelId;
}

type Reaction = {
  conversationId: string;
  id: string;
  targetId: string;
  fromMe: boolean;
  authorId: string | null;
  emoji: string;
  sentAt: Date;
  raw?: unknown;
};

/** One reaction per author and target: reacting again replaces it, an empty emoji removes it. */
export async function applyReaction(db: PeopleDb, r: Reaction): Promise<void> {
  const same = and(
    eq(messages.conversationId, r.conversationId),
    eq(messages.kind, "reaction"),
    eq(messages.quotedId, r.targetId),
    eq(messages.fromMe, r.fromMe),
    r.authorId ? eq(messages.authorIdentityId, r.authorId) : isNull(messages.authorIdentityId),
  );
  if (!r.emoji) {
    await db.delete(messages).where(same);
    return;
  }
  // The replaced row takes the channel's id of the newer reaction: a later redaction of that reaction must find it.
  const values = { body: r.emoji, sentAt: r.sentAt, raw: r.raw ?? null };
  const replace = async () => {
    if (r.id.startsWith("local:")) return db.update(messages).set(values).where(same).returning({ id: messages.id });
    try {
      return await db.update(messages).set({ ...values, id: r.id }).where(same).returning({ id: messages.id });
    } catch (error) {
      // A replay: another row of this conversation already holds that id.
      if (!isUniqueViolation(error, "messages_conversation_id_id_pk")) throw error;
      return db.update(messages).set(values).where(same).returning({ id: messages.id });
    }
  };
  if ((await replace()).length > 0) return;
  try {
    await db
      .insert(messages)
      .values({
        conversationId: r.conversationId,
        id: r.id,
        fromMe: r.fromMe,
        authorIdentityId: r.authorId,
        kind: "reaction",
        body: r.emoji,
        quotedId: r.targetId,
        ack: r.fromMe ? MESSAGE_ACK.sent : MESSAGE_ACK.delivered,
        sentAt: r.sentAt,
        raw: r.raw ?? null,
      })
      .onConflictDoNothing({ target: [messages.conversationId, messages.id] });
  } catch (error) {
    if (!isUniqueViolation(error, "messages_reaction_author_key")) throw error;
    await replace();
  }
}

/** Stores an edit: the previous text goes to message_edits. Identical text, a deleted or a missing message: nothing happens. */
export async function recordEdit(db: PeopleDb, conversationId: string, messageId: string, body: string, editedAt = new Date()): Promise<boolean> {
  return db.transaction(async (tx) => {
    const key = and(eq(messages.conversationId, conversationId), eq(messages.id, messageId));
    const [message] = await tx.select({ body: messages.body, isDeleted: messages.isDeleted }).from(messages).where(key).for("update");
    if (!message || message.isDeleted || message.body === body) return false;
    await tx.insert(messageEdits).values({ conversationId, messageId, body: message.body, editedAt });
    await tx.update(messages).set({ body, isEdited: true, searchText: normalizeForSearch(body) }).where(key);
    return true;
  });
}

/** Marks a message deleted and drops its text and file reference. */
export async function markDeleted(db: PeopleDb, conversationId: string, messageId: string): Promise<boolean> {
  const rows = await db
    .update(messages)
    .set({ isDeleted: true, body: null, mediaId: null, searchText: "" })
    .where(and(eq(messages.conversationId, conversationId), eq(messages.id, messageId), eq(messages.isDeleted, false)))
    .returning({ id: messages.id });
  return rows.length > 0;
}

/** ChannelHost.receiveMessage: see channels/types.ts. */
export async function receiveMessage(db: PeopleDb, connectionId: string, inbound: InboundMessage): Promise<{ conversationId: string; stored: boolean }> {
  const identity = await resolveIdentity(db, connectionId, inbound.chat);
  const conversationId = await resolveConversation(db, identity);
  const authorId = inbound.author ? (await resolveIdentity(db, connectionId, inbound.author)).id : null;
  const kind: MessageKind = inbound.kind ?? "text";

  if (kind === "reaction") {
    if (!inbound.quotedId) return { conversationId, stored: false };
    await applyReaction(db, {
      conversationId,
      id: inbound.id,
      targetId: inbound.quotedId,
      fromMe: inbound.fromMe,
      authorId,
      emoji: inbound.body ?? "",
      sentAt: inbound.sentAt,
      raw: inbound.raw,
    });
    publish({ type: "message", conversationId, id: inbound.quotedId });
    return { conversationId, stored: true };
  }

  // The echo of our own send: the provisional row takes the channel's id instead of a second row being stored.
  if (inbound.fromMe && inbound.clientId) {
    const [sent] = await db
      .select({ id: messages.id })
      .from(messages)
      // A failed send the owner removed locally is left alone: the delivered echo is stored as its own row.
      .where(and(eq(messages.conversationId, conversationId), eq(messages.clientId, inbound.clientId), eq(messages.isDeleted, false)));
    if (sent) {
      await adoptChannelId(db, conversationId, sent.id, inbound.id, inbound.ack ?? MESSAGE_ACK.server, inbound.raw);
      publish({ type: "message", conversationId, id: inbound.id });
      return { conversationId, stored: false };
    }
  }

  let ack = inbound.ack ?? (inbound.fromMe ? MESSAGE_ACK.server : MESSAGE_ACK.delivered);
  // History is already read; its seq 0 also keeps it out of "arrived after our last send" (queries.ts, unread).
  if (!inbound.fromMe && inbound.history) ack = Math.max(ack, MESSAGE_ACK.read);
  const inserted = await db
    .insert(messages)
    .values({
      conversationId,
      id: inbound.id,
      fromMe: inbound.fromMe,
      authorIdentityId: authorId,
      kind,
      body: inbound.body ?? null,
      ack,
      quotedId: inbound.quotedId ?? null,
      mediaId: inbound.mediaId ?? null,
      isForwarded: inbound.isForwarded ?? false,
      sentAt: inbound.sentAt,
      ...(inbound.history && { seq: 0 }),
      raw: inbound.raw ?? null,
      searchText: normalizeForSearch(inbound.body),
    })
    .onConflictDoNothing({ target: [messages.conversationId, messages.id] })
    .returning({ id: messages.id });
  if (inserted.length === 0) {
    if (inbound.ack !== undefined && (await moveAck(db, conversationId, inbound.id, inbound.ack))) {
      publish({ type: "message", conversationId, id: inbound.id });
    }
    return { conversationId, stored: false };
  }
  await touchLastMessageAt(db, conversationId, inbound.sentAt);
  publish({ type: "message", conversationId, id: inbound.id });
  return { conversationId, stored: true };
}

/** Runs `change` on the message a driver refers to and publishes when something changed. */
async function onRef(db: PeopleDb, connectionId: string, ref: MessageRef, change: (conversationId: string) => Promise<boolean>): Promise<void> {
  const conversationId = await conversationOfChat(db, connectionId, ref.chatId);
  if (conversationId && (await change(conversationId))) publish({ type: "message", conversationId, id: ref.id });
}

export const updateAck = (db: PeopleDb, connectionId: string, ref: MessageRef, ack: number) =>
  onRef(db, connectionId, ref, (conversationId) => moveAck(db, conversationId, ref.id, ack));

/**
 * Was the stored message written by whoever sends the edit or delete? Same side (from_me), and in groups the same
 * author identity. A missing message counts as a match: the change then finds nothing to apply.
 */
async function sameAuthor(db: PeopleDb, conversationId: string, ref: AuthoredMessageRef): Promise<boolean> {
  const [row] = await db
    .select({ fromMe: messages.fromMe, authorId: messages.authorIdentityId, authorExternalId: identities.externalId })
    .from(messages)
    .leftJoin(identities, eq(identities.id, messages.authorIdentityId))
    .where(and(eq(messages.conversationId, conversationId), eq(messages.id, ref.id)));
  if (!row) return true;
  return row.fromMe === ref.by.fromMe && (!row.authorId || row.authorExternalId === (ref.by.authorExternalId ?? null));
}

/** "ignored" when someone other than the message's author sent the edit or delete. */
async function onAuthoredRef(
  db: PeopleDb,
  connectionId: string,
  ref: AuthoredMessageRef,
  change: (conversationId: string) => Promise<boolean>,
): Promise<"done" | "ignored"> {
  let ignored = false;
  await onRef(db, connectionId, ref, async (conversationId) => {
    if (await sameAuthor(db, conversationId, ref)) return change(conversationId);
    ignored = true;
    return false;
  });
  return ignored ? "ignored" : "done";
}

export const applyEdit = (db: PeopleDb, connectionId: string, ref: AuthoredMessageRef, body: string, editedAt?: Date) =>
  onAuthoredRef(db, connectionId, ref, (conversationId) => recordEdit(db, conversationId, ref.id, body, editedAt));

/** A deleted reaction is removed (its target is what changes on screen); any other message is marked deleted. */
export const applyDelete = (db: PeopleDb, connectionId: string, ref: AuthoredMessageRef) =>
  onAuthoredRef(db, connectionId, ref, async (conversationId) => {
    const key = and(eq(messages.conversationId, conversationId), eq(messages.id, ref.id));
    const [reaction] = await db.delete(messages).where(and(key, eq(messages.kind, "reaction"))).returning({ targetId: messages.quotedId });
    if (!reaction) return markDeleted(db, conversationId, ref.id);
    if (reaction.targetId) publish({ type: "message", conversationId, id: reaction.targetId });
    return false;
  });

/**
 * ChannelHost.updateAckThrough: our messages on the channel's side whose order (sort_at, seq, id) is at or before
 * `throughId` (all when absent) move up to `ack`. An unknown `throughId` changes nothing.
 */
export async function updateAckThrough(db: PeopleDb, connectionId: string, chatId: string, ack: number, throughId?: string | null): Promise<void> {
  const conversationId = await conversationOfChat(db, connectionId, chatId);
  if (!conversationId) return;
  const rows = await db
    .update(messages)
    .set({ ack })
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.fromMe, true),
        sql`${messages.ack} >= 0 and ${messages.ack} < ${ack}`,
        sql`${messages.kind} <> 'reaction'`,
        // A provisional row was never confirmed by the channel.
        sql`${messages.id} not like 'local:%'`,
        // Null (nothing moves) when throughId is not stored.
        throughId
          ? sql`(${messages.sortAt}, ${messages.seq}, ${messages.id}) <= (select m.sort_at, m.seq, m.id from messages m where m.conversation_id = ${conversationId} and m.id = ${throughId})`
          : undefined,
      ),
    )
    .returning({ id: messages.id });
  for (const row of rows) publish({ type: "message", conversationId, id: row.id });
}
