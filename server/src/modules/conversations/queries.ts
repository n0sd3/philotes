// Read side of conversations: one query per page, previews and unread counts included (no N+1).
import type {
  Conversation,
  ConversationListParams,
  ConversationPage,
  ConversationSearchParams,
  ConversationSearchResult,
  ConversationUnread,
  Message,
  MessageKind,
  MessageListParams,
  MessagePage,
  MediaState,
} from "@philotes/shared";
import { idSchema } from "@philotes/shared";
import { inArray, sql, type SQL } from "drizzle-orm";
import { notFound, validationError } from "../../lib/errors.js";
import { escapeLike, normalizeForSearch } from "../../lib/text.js";
import type { PeopleDb } from "../people/service.js";

// drizzle hands raw timestamps back as PostgreSQL text: the queries format them as ISO 8601 UTC themselves.
const utc = (column: SQL) => sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
const ts = (column: string) => sql`${utc(sql.raw(column))} as ${sql.raw(column.split(".")[1]!)}`;

/**
 * Inbound messages that ARRIVED (seq, created_at) after our last message and after the last read (cleared_at),
 * written in the last 7 days, capped at 100: a reply in the same second as our send, or one delivered late with
 * an older channel time, still counts. History has seq 0 and ack 4, so it never counts nor moves "our last message".
 * Reactions never count, on either side; an inbound message read elsewhere (ack 4+) does not count.
 */
const unreadCount = sql`(select count(*)::int from (
    select 1 from messages u
     where u.conversation_id = c.id and not u.from_me and u.kind <> 'reaction' and not u.is_deleted and u.ack < 4
       and u.seq > coalesce((select max(o.seq) from messages o
                              where o.conversation_id = c.id and o.from_me and o.kind <> 'reaction'), 0)
       and u.created_at > coalesce(c.cleared_at, '-infinity') and u.sent_at > now() - interval '7 days'
     limit 100) capped)`;

type ConversationRow = {
  id: string;
  connection_id: string;
  channel: string;
  archived_at: string | null;
  blocked_at: string | null;
  muted_until: string | null;
  viewed_at: string | null;
  cleared_at: string | null;
  last_message_at: string | null;
  created_at: string;
  sort_key: string;
  identity_id: string;
  external_id: string;
  display_name: string | null;
  phone: string | null;
  is_group: boolean;
  avatar_media_id: string | null;
  person_id: string | null;
  person_display_name: string | null;
  lm_id: string | null;
  lm_from_me: boolean | null;
  lm_kind: MessageKind | null;
  lm_body: string | null;
  lm_ack: number | null;
  lm_is_deleted: boolean | null;
  lm_sent_at: string | null;
  unread_count: number;
};

/** The conversation row with identity, live person, preview (never a reaction) and unread count. */
const conversationSelect = sql`
  select c.id, c.connection_id, conn.channel, ${ts("c.archived_at")}, ${ts("c.blocked_at")}, ${ts("c.muted_until")},
         ${ts("c.viewed_at")}, ${ts("c.cleared_at")}, ${ts("c.last_message_at")}, ${ts("c.created_at")},
         coalesce(c.last_message_at, c.created_at)::text as sort_key,
         i.id as identity_id, i.external_id, i.display_name, i.phone, i.is_group, i.avatar_media_id,
         p.id as person_id, p.display_name as person_display_name,
         lm.id as lm_id, lm.from_me as lm_from_me, lm.kind as lm_kind, left(lm.body, 200) as lm_body, lm.ack as lm_ack,
         lm.is_deleted as lm_is_deleted, ${utc(sql`lm.sent_at`)} as lm_sent_at,
         ${unreadCount} as unread_count
    from conversations c
    join identities i on i.id = c.identity_id
    join connections conn on conn.id = c.connection_id
    left join people p on p.id = i.person_id and p.deleted_at is null
    left join lateral (
      select m.id, m.from_me, m.kind, m.body, m.ack, m.is_deleted, m.sent_at
        from messages m
       where m.conversation_id = c.id and m.kind <> 'reaction'
       order by m.sort_at desc, m.seq desc, m.id desc
       limit 1) lm on true`;

function toConversation(r: ConversationRow): Conversation {
  return {
    id: r.id,
    connectionId: r.connection_id,
    channel: r.channel,
    identity: {
      id: r.identity_id,
      externalId: r.external_id,
      displayName: r.display_name,
      phone: r.phone,
      isGroup: r.is_group,
      avatarMediaId: r.avatar_media_id,
    },
    person: r.person_id ? { id: r.person_id, displayName: r.person_display_name! } : null,
    archivedAt: r.archived_at,
    blockedAt: r.blocked_at,
    mutedUntil: r.muted_until,
    viewedAt: r.viewed_at,
    clearedAt: r.cleared_at,
    lastMessageAt: r.last_message_at,
    createdAt: r.created_at,
    lastMessage: r.lm_id
      ? {
          id: r.lm_id,
          fromMe: r.lm_from_me!,
          kind: r.lm_kind!,
          body: r.lm_body,
          ack: r.lm_ack!,
          isDeleted: r.lm_is_deleted!,
          sentAt: r.lm_sent_at!,
        }
      : null,
    unreadCount: r.unread_count,
  };
}

// The sort key travels as PostgreSQL text: a JS Date would drop the microseconds and skip or repeat rows.
const encodeCursor = (sortKey: string, id: string) => Buffer.from(JSON.stringify([sortKey, id])).toString("base64url");

function decodeCursor(cursor: string): [string, string] {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (Array.isArray(value) && typeof value[0] === "string" && idSchema.safeParse(value[1]).success && /^\d{4}-\d{2}-\d{2}[ T][\d:.]+(Z|[+-]\d{2}(:?\d{2})?)$/.test(value[0])) {
      return [value[0], value[1] as string];
    }
  } catch {
    // falls through to the validation error
  }
  throw validationError("cursor", "Invalid cursor");
}

const contains = (term: string) => `%${escapeLike(normalizeForSearch(term))}%`;

export async function listConversations(db: PeopleDb, params: ConversationListParams): Promise<ConversationPage> {
  const filters: SQL[] = [
    params.personId ? sql`i.person_id = ${params.personId}` : params.archived ? sql`c.archived_at is not null` : sql`c.archived_at is null`,
  ];
  if (params.q) {
    const digits = params.q.replace(/\D/g, "");
    const byText = sql`unaccent(lower(concat_ws(' ', i.display_name, p.display_name, i.external_id))) like ${contains(params.q)}`;
    filters.push(digits.length >= 3 && /^[\d\s()+.-]+$/.test(params.q) ? sql`(${byText} or i.phone like ${`%${digits}%`})` : byText);
  }
  if (params.cursor) {
    const [sortKey, id] = decodeCursor(params.cursor);
    filters.push(sql`(coalesce(c.last_message_at, c.created_at), c.id) < (${sortKey}::timestamptz, ${id}::uuid)`);
  }
  const { rows } = await db.execute<ConversationRow>(sql`
    ${conversationSelect}
     where ${sql.join(filters, sql` and `)}
     order by coalesce(c.last_message_at, c.created_at) desc, c.id desc
     limit ${params.limit + 1}`);
  const page = rows.slice(0, params.limit);
  const last = page.at(-1);
  return { items: page.map(toConversation), nextCursor: rows.length > params.limit && last ? encodeCursor(last.sort_key, last.id) : null };
}

export async function getConversation(db: PeopleDb, id: string): Promise<Conversation> {
  const { rows } = await db.execute<ConversationRow>(sql`${conversationSelect} where c.id = ${id}`);
  if (!rows[0]) throw notFound("Conversation");
  return toConversation(rows[0]);
}

export async function listUnread(db: PeopleDb): Promise<ConversationUnread> {
  const { rows } = await db.execute<{ id: string; unread_count: number }>(sql`
    select id, unread_count from (
      select c.id, c.last_message_at, ${unreadCount} as unread_count
        from conversations c
       where c.archived_at is null and c.blocked_at is null and (c.muted_until is null or c.muted_until <= now())
         and c.last_message_at > now() - interval '7 days') x
     where unread_count > 0
     order by last_message_at desc`);
  return { items: rows.map((r) => ({ id: r.id, unreadCount: r.unread_count })) };
}

type MessageRow = {
  conversation_id: string;
  id: string;
  client_id: string | null;
  from_me: boolean;
  kind: MessageKind;
  body: string | null;
  ack: number;
  quoted_id: string | null;
  is_edited: boolean;
  is_deleted: boolean;
  is_forwarded: boolean;
  is_starred: boolean;
  sent_at: string;
  error: { message: string; uncertain?: boolean } | null;
  author_id: string | null;
  author_display_name: string | null;
  media_id: string | null;
  mime: string | null;
  size: number | string | null;
  media_name: string | null;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  media_state: MediaState | null;
  ai_text: string | null;
  reactions: Message["reactions"];
  edits: Message["edits"];
};

/** A message row with author, file, reactions and previous texts; reaction rows themselves are never listed. */
const messageSelect = sql`
  select m.conversation_id, m.id, m.client_id, m.from_me, m.kind, m.body, m.ack, m.quoted_id, m.is_edited, m.is_deleted,
         m.is_forwarded, m.is_starred, ${ts("m.sent_at")}, m.error,
         a.id as author_id, a.display_name as author_display_name,
         f.id as media_id, f.mime, f.size, f.name as media_name, f.width, f.height, f.duration_ms, f.state as media_state, f.ai_text,
         coalesce((select json_agg(json_build_object('emoji', r.body, 'fromMe', r.from_me, 'authorId', r.author_identity_id) order by r.sent_at)
                     from messages r
                    where r.conversation_id = m.conversation_id and r.kind = 'reaction' and r.quoted_id = m.id), '[]') as reactions,
         case when m.is_edited then coalesce((select json_agg(json_build_object('body', e.body, 'editedAt', ${utc(sql`e.edited_at`)}) order by e.edited_at)
                     from message_edits e
                    where e.conversation_id = m.conversation_id and e.message_id = m.id), '[]') else '[]' end as edits
    from messages m
    left join identities a on a.id = m.author_identity_id
    left join media_files f on f.id = m.media_id`;

function toMessage(r: MessageRow): Message {
  return {
    id: r.id,
    conversationId: r.conversation_id,
    clientId: r.client_id,
    fromMe: r.from_me,
    author: r.author_id ? { id: r.author_id, displayName: r.author_display_name } : null,
    kind: r.kind,
    body: r.body,
    ack: r.ack,
    quotedId: r.quoted_id,
    media: r.media_id
      ? {
          id: r.media_id,
          mime: r.mime!,
          size: Number(r.size),
          name: r.media_name,
          width: r.width,
          height: r.height,
          durationMs: r.duration_ms,
          state: r.media_state!,
          aiText: r.ai_text,
        }
      : null,
    isEdited: r.is_edited,
    isDeleted: r.is_deleted,
    isForwarded: r.is_forwarded,
    isStarred: r.is_starred,
    sentAt: r.sent_at,
    error: r.error,
    reactions: r.reactions,
    edits: r.edits,
  };
}

export async function getMessage(db: PeopleDb, conversationId: string, messageId: string): Promise<Message> {
  const { rows } = await db.execute<MessageRow>(sql`${messageSelect} where m.conversation_id = ${conversationId} and m.id = ${messageId}`);
  if (!rows[0]) throw notFound("Message");
  return toMessage(rows[0]);
}

/**
 * Newest first: the latest page, the page `before` a message, or a window `around` one; `q` filters by text.
 * Order: channel time to the second, then arrival (seq), then id, so a page never skips or repeats a message.
 */
export async function listMessages(db: PeopleDb, conversationId: string, params: MessageListParams): Promise<MessagePage> {
  const base = [sql`m.conversation_id = ${conversationId}`, sql`m.kind <> 'reaction'`];
  if (params.q) base.push(sql`m.search_text like ${contains(params.q)}`);
  const anchorOf = async (id: string) => {
    const { rows } = await db.execute<{ found: number }>(sql`select 1 as found from messages where conversation_id = ${conversationId} and id = ${id}`);
    if (!rows[0]) throw notFound("Message");
    return sql`(select b.sort_at, b.seq, b.id from messages b where b.conversation_id = ${conversationId} and b.id = ${id})`;
  };
  const page = (filters: SQL[], order: "desc" | "asc", limit: number) =>
    db.execute<MessageRow>(sql`
      ${messageSelect}
       where ${sql.join(filters, sql` and `)}
       order by m.sort_at ${sql.raw(order)}, m.seq ${sql.raw(order)}, m.id ${sql.raw(order)}
       limit ${limit + 1}`);

  if (params.around) {
    const anchor = await anchorOf(params.around);
    const olderCount = Math.ceil(params.limit / 2);
    const newerCount = params.limit - olderCount;
    const [older, newer] = await Promise.all([
      page([...base, sql`(m.sort_at, m.seq, m.id) <= ${anchor}`], "desc", olderCount),
      page([...base, sql`(m.sort_at, m.seq, m.id) > ${anchor}`], "asc", newerCount),
    ]);
    return {
      items: [...newer.rows.slice(0, newerCount).reverse(), ...older.rows.slice(0, olderCount)].map(toMessage),
      hasOlder: older.rows.length > olderCount,
      hasNewer: newer.rows.length > newerCount,
    };
  }
  const filters = params.before ? [...base, sql`(m.sort_at, m.seq, m.id) < ${await anchorOf(params.before)}`] : base;
  const { rows } = await page(filters, "desc", params.limit);
  return { items: rows.slice(0, params.limit).map(toMessage), hasOlder: rows.length > params.limit, hasNewer: !!params.before };
}

/** Matching messages across every conversation, newest first. */
export async function searchMessages(db: PeopleDb, params: ConversationSearchParams): Promise<ConversationSearchResult> {
  const { rows } = await db.execute<MessageRow>(sql`
    ${messageSelect}
     where m.search_text like ${contains(params.q)} and m.kind <> 'reaction'
     order by m.sort_at desc, m.seq desc, m.conversation_id desc, m.id desc
     limit ${params.limit + 1}`);
  const hits = rows.slice(0, params.limit);
  const ids = [...new Set(hits.map((r) => r.conversation_id))];
  const conversations = ids.length
    ? (await db.execute<ConversationRow>(sql`${conversationSelect} where ${inArray(sql`c.id`, ids)}`)).rows.map(toConversation)
    : [];
  const byId = new Map(conversations.map((c) => [c.id, c]));
  return {
    items: hits.map((r) => {
      const { id, channel, identity, person } = byId.get(r.conversation_id)!;
      return { conversation: { id, channel, identity, person }, message: toMessage(r) };
    }),
    hasMore: rows.length > params.limit,
  };
}
