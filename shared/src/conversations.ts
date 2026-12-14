// API contract of the "conversations" feature: conversations, their messages and the event stream ids.
// A conversation exists for one identity on one connection; it is never opened, closed or assigned.
import { z } from "zod";
import { idSchema } from "./common.js";

export const messageKinds = [
  "text",
  "image",
  "video",
  "audio",
  "document",
  "sticker",
  "location",
  "contact",
  "reaction",
  "system",
  "unsupported",
] as const;
export const messageKindSchema = z.enum(messageKinds);
export type MessageKind = z.infer<typeof messageKindSchema>;

export const mediaStates = ["ready", "pending", "unavailable"] as const;
export const mediaStateSchema = z.enum(mediaStates);
export type MediaState = z.infer<typeof mediaStateSchema>;

/** Chosen by the client for every send; repeating it returns the stored message instead of sending again. */
export const messageClientIdSchema = z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/);
/** A channel's message id (not a uuid; it repeats across conversations). */
export const messageIdSchema = z.string().min(1).max(256);
const searchTerm = z.string().trim().min(3).max(200);

/** -1 failed, 0 pending, 1 sent to the channel, 2 accepted by the server, 3 delivered, 4 read, 5 played. */
export const MESSAGE_ACK = { failed: -1, pending: 0, sent: 1, server: 2, delivered: 3, read: 4, played: 5 } as const;

export const conversationListParamsSchema = z.object({
  q: z.string().trim().min(1).max(200).optional(),
  archived: z.stringbool().optional(),
  /** Conversations linked to this person, archived or not (`archived` is ignored). */
  personId: idSchema.optional(),
  /** Opaque `nextCursor` of the previous page. */
  cursor: z.string().min(1).max(500).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type ConversationListParams = z.infer<typeof conversationListParamsSchema>;

export const conversationUpdateInputSchema = z.object({
  archived: z.boolean().optional(),
  blocked: z.boolean().optional(),
  /** Null unmutes; a far date mutes "forever". */
  mutedUntil: z.iso.datetime({ offset: true }).nullable().optional(),
});
export type ConversationUpdateInput = z.infer<typeof conversationUpdateInputSchema>;

export const conversationPersonInputSchema = z.object({ personId: idSchema });
export type ConversationPersonInput = z.infer<typeof conversationPersonInputSchema>;

/** Opens (finds or creates) the conversation for a person's phone or a typed address on a connection. */
export const conversationStartInputSchema = z
  .object({
    connectionId: idSchema,
    personId: idSchema.optional(),
    address: z.string().trim().min(1).max(256).optional(),
  })
  .refine((v) => !!v.personId !== !!v.address, { message: "Give either personId or address", path: ["address"] });
export type ConversationStartInput = z.infer<typeof conversationStartInputSchema>;

export const messageListParamsSchema = z.object({
  /** Messages older than this message id (keyset). */
  before: messageIdSchema.optional(),
  /** A window of messages centred on this message id. */
  around: messageIdSchema.optional(),
  /** Text search inside the conversation (unaccented, case-insensitive). */
  q: searchTerm.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type MessageListParams = z.infer<typeof messageListParamsSchema>;

export const conversationSearchParamsSchema = z.object({
  q: searchTerm,
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ConversationSearchParams = z.infer<typeof conversationSearchParamsSchema>;

export const messageSendInputSchema = z.object({
  clientId: messageClientIdSchema,
  body: z.string().trim().min(1).max(65536),
  quotedId: messageIdSchema.optional(),
});
export type MessageSendInput = z.infer<typeof messageSendInputSchema>;

/** Text fields of the multipart media upload (the file is the single file part). */
export const messageMediaFieldsSchema = z.object({
  clientId: messageClientIdSchema,
  caption: z.string().trim().max(65536).optional(),
  quotedId: messageIdSchema.optional(),
});
export type MessageMediaFields = z.infer<typeof messageMediaFieldsSchema>;

export const messageEditInputSchema = z.object({ body: z.string().trim().min(1).max(65536) });
export type MessageEditInput = z.infer<typeof messageEditInputSchema>;

/** An empty emoji removes the owner's reaction. */
export const messageReactionInputSchema = z.object({ emoji: z.string().trim().max(32) });
export type MessageReactionInput = z.infer<typeof messageReactionInputSchema>;

export const messageStarInputSchema = z.object({ starred: z.boolean() });
export type MessageStarInput = z.infer<typeof messageStarInputSchema>;

export const messageMediaSchema = z.object({
  id: idSchema,
  mime: z.string(),
  size: z.number().int(),
  name: z.string().nullable(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  durationMs: z.number().int().nullable(),
  state: mediaStateSchema,
  /** The transcription (audio) or description (image) made by local AI, or null (v0.9). Optional only so v0.8 code compiles; the server always sets it. */
  aiText: z.string().nullable().optional(),
});
export type MessageMedia = z.infer<typeof messageMediaSchema>;

export const messageSchema = z.object({
  id: messageIdSchema,
  conversationId: idSchema,
  clientId: z.string().nullable(),
  fromMe: z.boolean(),
  /** Who wrote it, in group conversations. */
  author: z.object({ id: idSchema, displayName: z.string().nullable() }).nullable(),
  kind: messageKindSchema,
  body: z.string().nullable(),
  ack: z.number().int(),
  quotedId: z.string().nullable(),
  media: messageMediaSchema.nullable(),
  isEdited: z.boolean(),
  isDeleted: z.boolean(),
  isForwarded: z.boolean(),
  isStarred: z.boolean(),
  sentAt: z.iso.datetime(),
  /** `uncertain: true`: the channel may have accepted the message; it is never retried automatically. */
  error: z.object({ message: z.string(), uncertain: z.boolean().optional() }).nullable(),
  reactions: z.array(z.object({ emoji: z.string(), fromMe: z.boolean(), authorId: idSchema.nullable() })),
  /** Previous texts, oldest first. */
  edits: z.array(z.object({ body: z.string().nullable(), editedAt: z.iso.datetime() })),
});
export type Message = z.infer<typeof messageSchema>;

export const conversationSchema = z.object({
  id: idSchema,
  connectionId: idSchema,
  channel: z.string(),
  identity: z.object({
    id: idSchema,
    externalId: z.string(),
    displayName: z.string().nullable(),
    phone: z.string().nullable(),
    isGroup: z.boolean(),
    avatarMediaId: idSchema.nullable(),
  }),
  /** The linked person, unless that person is in the trash. */
  person: z.object({ id: idSchema, displayName: z.string() }).nullable(),
  archivedAt: z.iso.datetime().nullable(),
  blockedAt: z.iso.datetime().nullable(),
  mutedUntil: z.iso.datetime().nullable(),
  viewedAt: z.iso.datetime().nullable(),
  clearedAt: z.iso.datetime().nullable(),
  lastMessageAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  /** Never a reaction. */
  lastMessage: z
    .object({
      id: z.string(),
      fromMe: z.boolean(),
      kind: messageKindSchema,
      body: z.string().nullable(),
      ack: z.number().int(),
      isDeleted: z.boolean(),
      sentAt: z.iso.datetime(),
    })
    .nullable(),
  /** Inbound messages newer than our last message, the last read and 7 days ago; at most 100. */
  unreadCount: z.number().int(),
});
export type Conversation = z.infer<typeof conversationSchema>;

export type ConversationPage = { items: Conversation[]; nextCursor: string | null };
export type MessagePage = { items: Message[]; hasOlder: boolean; hasNewer: boolean };
/** GET /conversations/unread: conversations with unread messages, archived, blocked and muted ones left out. */
export type ConversationUnread = { items: Array<{ id: string; unreadCount: number }> };
/** GET /conversations/search: matching messages across every conversation, newest first. */
export type ConversationSearchResult = {
  items: Array<{ conversation: Pick<Conversation, "id" | "channel" | "identity" | "person">; message: Message }>;
  hasMore: boolean;
};
