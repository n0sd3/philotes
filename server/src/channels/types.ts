// The contract of every channel (docs/ARCHITECTURE.md, "Channels"). A driver touches the application only
// through the ChannelHost it receives in start(); its own tables are reached through host.db.
import type { ChannelUnavailableReason, ConnectionCapabilities, ConnectionLogin, ConnectionStatus, MessageKind, NetworkUser } from "@philotes/shared";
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

  // ---- v0.3 (docs/ARCHITECTURE.md, "v0.3 contract") ----

  /**
   * Set when the channel is known to this build but cannot be used in this installation: the runtime lists it with
   * `available: false` and this reason, and driverFor() refuses it.
   */
  readonly unavailableReason?: ChannelUnavailableReason | null;
  /**
   * The login step machine (pairing method "login"). Called only while the connection runs. They throw
   * ChannelLoginError for a stale step, a login already done or invalid values; a refusal by the network is an
   * "error" step in the answer, and any other error becomes 502 CHANNEL_REFUSED.
   */
  getLogin?(connectionId: string): Promise<ConnectionLogin>;
  startLogin?(connectionId: string, flowId: string): Promise<ConnectionLogin>;
  submitLoginStep?(connectionId: string, stepId: string, values: Record<string, string>): Promise<ConnectionLogin>;
  /** Abandons a login in progress; idempotent. */
  cancelLogin?(connectionId: string): Promise<void>;
  /** People on the network matching `query`; their `address` starts a conversation (resolveAddress). Only while running. */
  searchUsers?(connectionId: string, query: string): Promise<NetworkUser[]>;
}

export type ChannelLoginErrorCode = "LOGIN_STEP_STALE" | "LOGIN_ALREADY_DONE" | "LOGIN_VALUES_INVALID";

/**
 * Thrown by the login methods. LOGIN_STEP_STALE and LOGIN_ALREADY_DONE become 409 with that code;
 * LOGIN_VALUES_INVALID becomes 400 VALIDATION_ERROR at `values.<field>`.
 */
export class ChannelLoginError extends Error {
  constructor(
    readonly code: ChannelLoginErrorCode,
    readonly field?: string,
  ) {
    super(code);
    this.name = "ChannelLoginError";
  }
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
  /** `metadata` (v0.3): the identity's stored metadata after the upsert, so a driver can tell what it already saved. */
  upsertIdentity(party: InboundParty): Promise<{ identityId: string; personId: string | null; metadata?: Record<string, unknown> | null }>;
  /**
   * v0.3. Our messages in the chat's conversation whose order (sort_at, seq, id) is at or before `throughId` (all of
   * them when absent) and whose ack is lower move to `ack`: cumulative read receipts and acks inferred from activity.
   */
  updateAckThrough?(chatId: string, ack: number, throughId?: string | null): Promise<void>;
  /**
   * The QR text is kept in memory only, until the status leaves "pairing". `disable` also clears
   * connections.enabled, so the connection does not start again by itself at the next boot (logged out, QR limit).
   */
  setStatus(status: ConnectionStatus, detail?: string | null, opts?: { qr?: string | null; selfExternalId?: string | null; disable?: boolean }): Promise<void>;
  saveSecret(value: string | null): Promise<void>;
  loadSecret(): Promise<string | null>;
  saveCursor(cursor: string | null): Promise<void>;
  /** v0.3. The login state changed (new step, QR renewed, done, error): publishes {type: "connection", id}; the screens refetch GET /connections/:id/login. */
  loginChanged?(): void;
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
