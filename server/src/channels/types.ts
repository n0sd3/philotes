// The contract of every channel (docs/ARCHITECTURE.md, "Channels"). A driver touches the application only
// through the ChannelHost it receives in start(); its own tables are reached through host.db.
import type { ConnectionCapabilities, ConnectionStatus, MessageKind } from "@philotes/shared";
import type { FastifyBaseLogger } from "fastify";
import type { Readable } from "node:stream";
import type { Db } from "../db/client.js";
import type { connections } from "../db/schema.js";

/** A connection as a driver sees it: the sealed secret stays out (use host.loadSecret). */
export type ConnectionRow = Omit<typeof connections.$inferSelect, "secret">;

export type ChannelCapabilities = ConnectionCapabilities;

/** Where a send goes: `chatId` is the external id of the conversation's identity on the channel. */
export interface SendTarget {
  connectionId: string;
  conversationId: string;
  chatId: string;
  isGroup: boolean;
}

/** The channel's answer to a send: its message id, and the ack when it already knows more than "sent" (1). */
export interface SentMessage {
  id: string;
  ack?: number;
  /** The channel's own form of the message, stored so the driver can answer a resend request later. */
  raw?: unknown;
}

/** A file to send, already stored on disk by the server. */
export interface OutgoingMedia {
  path: string;
  mime: string;
  name: string;
  size: number;
  kind: MessageKind;
}

/** Result of resolveAddress: the address as the channel knows it. */
export interface ResolvedAddress {
  externalId: string;
  phone?: string | null;
  displayName?: string | null;
}

export interface ChannelDriver {
  /** "whatsapp", "telegram", "discord", "instagram", "messenger", "demo". */
  channel: string;
  capabilities: ChannelCapabilities;
  /** Idempotent. */
  start(connection: ConnectionRow, host: ChannelHost): Promise<void>;
  /** Limited to 15 seconds at shutdown; the host keeps working until it resolves (drain queues, save credentials). */
  stop(connectionId: string, opts: { logout: boolean }): Promise<void>;
  requestPairingCode?(connectionId: string, phone: string): Promise<string>;
  /** Validates and normalizes a typed address (or a person's phone); null = not reachable on this channel. */
  resolveAddress?(connectionId: string, address: string): Promise<ResolvedAddress | null>;
  /**
   * Throw ChannelRejectedError when the channel certainly did not take the message; any other error, or no answer
   * within 60 seconds, is stored as uncertain.
   */
  sendText(target: SendTarget, text: string, opts: { quotedId?: string; clientId: string }): Promise<SentMessage>;
  sendMedia?(target: SendTarget, media: OutgoingMedia, opts: { caption?: string; quotedId?: string; clientId: string }): Promise<SentMessage>;
  /** An empty emoji removes the reaction. */
  sendReaction?(target: SendTarget, messageId: string, emoji: string): Promise<void>;
  editMessage?(target: SendTarget, messageId: string, text: string): Promise<void>;
  deleteMessage?(target: SendTarget, messageId: string): Promise<void>;
  sendTyping?(target: SendTarget, state: "composing" | "recording" | "paused"): Promise<void>;
  markRead?(target: SendTarget, messageIds: string[]): Promise<void>;
  setBlocked?(target: SendTarget, blocked: boolean): Promise<void>;
}

/** A participant as the channel knows it: the chat of a conversation, or the author of a group message. */
export interface InboundParty {
  externalId: string;
  displayName?: string | null;
  /** Any format; stored as bare digits and used to link the identity to a person. */
  phone?: string | null;
  /** Used only to link the identity to a person (kept in metadata). */
  email?: string | null;
  isGroup?: boolean;
  avatarMediaId?: string | null;
  metadata?: Record<string, unknown>;
}

export interface InboundMessage {
  /** The channel's message id. */
  id: string;
  /** The conversation's other side (for groups, the group). */
  chat: InboundParty;
  /** Who wrote it, in groups. */
  author?: InboundParty;
  fromMe: boolean;
  /** Default "text". Reactions: kind "reaction", `quotedId` = target, body = emoji ("" removes). */
  kind?: MessageKind;
  body?: string | null;
  quotedId?: string | null;
  /** From host.storeMedia. */
  mediaId?: string | null;
  sentAt: Date;
  ack?: number;
  isForwarded?: boolean;
  raw?: unknown;
  /**
   * True only for messages of a history synchronisation: they never count as unread. Messages delivered late
   * after the application was offline are not history: they count as unread.
   */
  history?: boolean;
  /** Our own send echoed by the channel, when the driver knows its clientId. */
  clientId?: string | null;
}

/** A stored message, addressed the way a driver knows it: the chat's external id plus the message id. */
export interface MessageRef {
  chatId: string;
  id: string;
}

/** A message ref plus who sent the edit or delete: applied only when that is the stored message's author. */
export interface AuthoredMessageRef extends MessageRef {
  by: {
    fromMe: boolean;
    /** In groups, the external id of the participant who sent the edit or delete (as the author was stored). */
    authorExternalId?: string | null;
  };
}

export interface StoreMediaMeta {
  /** External id of the chat the file belongs to (its conversation is created when missing). */
  chatId: string;
  mime: string;
  name?: string | null;
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
}

/** What the server gives a driver for one connection. */
export interface ChannelHost {
  readonly connectionId: string;
  /** The single inbound entry: resolves identity and conversation, stores, publishes one event. Idempotent by (conversation, id). */
  receiveMessage(message: InboundMessage): Promise<{ conversationId: string; stored: boolean }>;
  /** Moves forward only; a failure (-1) never demotes an accepted message. */
  updateAck(ref: MessageRef, ack: number): Promise<void>;
  /** Ignored (logged at debug) unless `ref.by` matches the stored message's from_me and, in groups, its author. */
  applyEdit(ref: AuthoredMessageRef, body: string, editedAt?: Date): Promise<void>;
  applyDelete(ref: AuthoredMessageRef): Promise<void>;
  upsertIdentity(party: InboundParty): Promise<{ identityId: string; personId: string | null }>;
  /**
   * The QR text is kept in memory only, until the status leaves "pairing". `disable` also clears
   * connections.enabled, so the connection does not start again by itself at the next boot (logged out, QR limit).
   */
  setStatus(status: ConnectionStatus, detail?: string | null, opts?: { qr?: string | null; selfExternalId?: string | null; disable?: boolean }): Promise<void>;
  saveSecret(value: string | null): Promise<void>;
  loadSecret(): Promise<string | null>;
  saveCursor(cursor: string | null): Promise<void>;
  /** Streams to DATA_DIR/media; rejects (and deletes the partial file) past MEDIA_MAX_BYTES. */
  storeMedia(stream: Readable, meta: StoreMediaMeta): Promise<{ mediaId: string; size: number }>;
  readonly logger: FastifyBaseLogger;
  readonly db: Db;
}

/** Thrown by a driver when the channel certainly did not accept a message: the message is stored as failed (ack -1). */
export class ChannelRejectedError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "ChannelRejectedError";
  }
}
