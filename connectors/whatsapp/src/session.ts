// One WhatsApp session per connection: the socket's lifecycle (pairing, reconnect, logout), the inbound event
// handlers and the outbound actions. Only one socket lives per connection: every handler checks the generation it
// was created for, and connect() is guarded by an in-flight promise.
import { ChannelRejectedError, type ChannelHost, type ConnectionRow, type InboundParty, type OutgoingMedia, type SendTarget, type SentMessage } from "@philotes/server/channels";
import { sql } from "drizzle-orm";
import { rm } from "node:fs/promises";
import type { Readable } from "node:stream";
import type {
  AnyMessageContent,
  AuthenticationCreds,
  ConnectionState,
  Contact,
  GroupMetadata,
  MessageUpsertType,
  MessageUserReceiptUpdate,
  proto,
  UserFacingSocketConfig,
  WACallEvent,
  WAMessage,
  WAMessageKey,
  WAMessageUpdate,
  WASocket,
} from "libzapitu-rf";
import wa from "./wa.js";
import { createKeyStore, CredsWriter, fromJson, loadCreds, type KeyStore } from "./authState.js";
import { TtlCache } from "./cache.js";
import { attachEarlyBuffer } from "./earlyBuffer.js";
import { isLid, isPhoneJid, LidMap, normalizeJid } from "./lids.js";
import { type MediaTools, withIdleTimeout } from "./media.js";
import { normalize, rawOf, sentAtOf, type MediaSpec } from "./normalize.js";
import { closeAction, reconnectDelayMs, shouldClearPartialCreds } from "./reconnect.js";
import { digitsOf, phoneVariants, toWhatsAppMarkup } from "./text.js";
import type { WaVersion } from "./version.js";

/** [platform, browser, OS version]: code pairing refuses the "Desktop" type, and the third item must look like an OS version. */
export const BROWSER: [string, string, string] = ["Windows", "Chrome", "10.0.22631"];
const MAX_QR = 3;
const PAIRING_WAIT_MS = 15_000;
/** Also the download's limit for the response headers (driver.ts): past them, this idle guard takes over. */
export const MEDIA_IDLE_MS = 60_000;
const IMAGE_AS_IS = /^image\/(jpeg|png)$/i;
const PICTURE_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;
/** Receipts per status (proto.WebMessageInfo.Status): server ack, delivered, read, played. */
const STATUS_ACK: Record<number, number> = { 2: 2, 3: 3, 4: 4, 5: 5 };

export type SocketFactory = (config: UserFacingSocketConfig) => WASocket;
export type Download = (content: MediaSpec["content"], type: MediaSpec["type"]) => Promise<Readable>;

export interface SessionDeps {
  makeSocket: SocketFactory;
  version: () => Promise<WaVersion>;
  download: Download;
  tools: MediaTools;
  fetchPicture: (url: string) => Promise<Readable>;
  random?: () => number;
}

/** Broadcast lists, status updates and channels are not conversations in this version: the session drops them. */
export const ignoreJid = (jid: string): boolean => !!(wa.isJidBroadcast(jid) || wa.isJidStatusBroadcast(jid) || wa.isJidNewsletter(jid));

/**
 * What the library itself skips: broadcast lists only. Status updates and channels still go through it, because it
 * acks a skipped stanza without decrypting it, so the Signal state it carries would never be processed.
 */
export const libraryIgnoresJid = (jid: string): boolean => !!wa.isJidBroadcast(jid) && !wa.isJidStatusBroadcast(jid);

/** Fields of the library's warnings and errors that carry phone ids, LIDs or whole stanzas. */
const LIBRARY_REDACT = ["key", "node", "attrs", "content", "from", "jid", "remoteJid", "participant", "ids", "data", "err.data", "error.data", "error.node"];

/** The library's logger: warnings and errors only, without the ids and stanzas they carry. */
export const libraryLogger = (logger: ChannelHost["logger"]): NonNullable<UserFacingSocketConfig["logger"]> =>
  logger.child({ lib: "whatsapp" }, { level: "warn", redact: { paths: LIBRARY_REDACT, censor: "[redacted]" } }) as unknown as NonNullable<UserFacingSocketConfig["logger"]>;

const statusCodeOf = (error: unknown): number | undefined => (error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;

type Db = ChannelHost["db"];

export class WaSession {
  readonly keys: KeyStore;
  readonly lids: LidMap;
  private readonly writer: CredsWriter;
  private readonly db: Db;
  private creds: AuthenticationCreds | undefined;
  private sock: WASocket | undefined;
  private generation = 0;
  private connecting: Promise<void> | undefined;
  private connectingGeneration = 0;
  private stopped = true;
  private connected = false;
  private attempts = 0;
  private timer: NodeJS.Timeout | undefined;
  private qrCount = 0;
  private codePairing = false;
  private qrWaiters: Array<() => void> = [];
  private inbound: Promise<void> = Promise.resolve();
  private lifecycle: Promise<void> = Promise.resolve();
  private readonly ackLocks = new Map<string, Promise<void>>();
  /** Highest ack sent per message, only to skip repeats in a burst: the server's update is forward-only anyway. */
  private readonly acks = new TtlCache<number>(10 * 60_000);
  private readonly chatIds = new Map<string, string>();
  private readonly picturesChecked = new Set<string>();
  /** Recent sends for getMessage: a recipient that failed to decrypt asks for the message again within seconds. */
  readonly sent = new TtlCache<proto.IMessage>(120_000);
  /** Outside the socket so the decrypt-retry counts survive reconnects. */
  readonly retryCounter = new TtlCache(60_000);
  readonly groups = new TtlCache<GroupMetadata>(5 * 60_000);

  constructor(
    readonly row: ConnectionRow,
    readonly host: ChannelHost,
    private readonly deps: SessionDeps,
  ) {
    this.db = host.db;
    this.keys = createKeyStore(host.db, row.id);
    this.lids = new LidMap(host.db, row.id);
    this.writer = new CredsWriter((value) => host.saveSecret(value), host.logger);
  }

  get socket(): WASocket | undefined {
    return this.sock;
  }

  /** Idempotent: a live or starting session is left alone; a stopped one (logout, replaced, QR expired) starts again. */
  async start(): Promise<void> {
    if (!this.stopped && (this.sock || this.connecting || this.timer)) return;
    this.stopped = false;
    await this.connect();
  }

  async stop(logout: boolean): Promise<void> {
    this.stopped = true;
    this.generation++;
    clearTimeout(this.timer);
    this.timer = undefined;
    const sock = this.sock;
    this.sock = undefined;
    this.connected = false;
    this.releaseQrWaiters();
    if (logout && sock) {
      // Unlinks the device on the phone: irreversible, the next start pairs again.
      try {
        await sock.logout();
      } catch (error) {
        this.host.logger.warn({ err: { message: (error as Error).message } }, "logout request failed");
      }
    }
    // The library's logout ends the socket only when its request went through (not while still connecting).
    sock?.end(undefined);
    // Events the library already acked are handled before the session lets go; the host still answers meanwhile.
    await this.idle();
    if (logout) await this.wipe();
    await this.writer.idle();
  }

  /** Pairing by code works only on the unpaired socket that is showing QR codes: start one when needed and wait for it. */
  async requestPairingCode(phone: string): Promise<string> {
    const digits = digitsOf(phone);
    if (digits.length < 10 || digits.length > 15) throw new ChannelRejectedError("Invalid phone number for pairing", "invalid_phone");
    if (this.creds?.registered) throw new ChannelRejectedError("This connection is already paired", "already_paired");
    if (!this.sock || this.qrCount === 0) {
      const ready = new Promise<void>((resolve) => this.qrWaiters.push(resolve));
      if (this.stopped || !this.sock) {
        this.stopped = false;
        this.qrCount = 0;
        clearTimeout(this.timer);
        this.timer = undefined;
        this.connect().catch((error: Error) => this.host.logger.warn({ err: { message: error.message } }, "pairing socket failed to start"));
      }
      let timeout: NodeJS.Timeout | undefined;
      await Promise.race([ready, new Promise((resolve) => (timeout = setTimeout(resolve, PAIRING_WAIT_MS)))]);
      clearTimeout(timeout);
    }
    const sock = this.sock;
    if (!sock || this.qrCount === 0) throw new ChannelRejectedError("WhatsApp did not answer in time; try again", "pairing_timeout");
    const code = await sock.requestPairingCode(digits);
    this.codePairing = true;
    // The owner needs time to type the code; the QR limit would otherwise close the socket first.
    this.qrCount = 0;
    return code;
  }

  // ---- lifecycle ------------------------------------------------------------------------------------------

  /** Joins the start in flight; one that a stop made stale would end without a socket, so a new one runs after it. */
  private connect(): Promise<void> {
    if (this.connecting && this.connectingGeneration === this.generation) return this.connecting;
    const generation = ++this.generation;
    const run: Promise<void> = (this.connecting ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => this.open(generation))
      .finally(() => {
        if (this.connecting === run) this.connecting = undefined;
      });
    this.connecting = run;
    this.connectingGeneration = generation;
    return run;
  }

  private async open(generation: number): Promise<void> {
    const current = () => generation === this.generation;
    if (!current()) return;
    // Kept in memory across reconnects: right after pairing (515) the newest credentials may still be queued for saving.
    if (!this.creds) {
      let loaded = await loadCreds(() => this.host.loadSecret());
      if (!current()) return;
      // Without paired credentials, stored keys belong to an old pairing (the server cleared the secret on logout), and
      // the partial credentials of a code pairing that never completed would log in as a device that does not exist.
      if (!loaded.me || shouldClearPartialCreds(undefined, loaded)) {
        await this.wipe();
        if (!current()) return;
        loaded = wa.initAuthCreds();
      }
      this.creds = loaded;
    }
    const version = await this.deps.version();
    if (!current() || this.stopped) return;
    const creds = this.creds;
    const sock = this.deps.makeSocket({
      auth: { creds, keys: this.keys },
      version,
      browser: BROWSER,
      logger: libraryLogger(this.host.logger),
      printQRInTerminal: false,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      emitOwnEvents: false,
      generateHighQualityLinkPreview: false,
      defaultQueryTimeoutMs: 60_000,
      transactionOpts: { maxCommitRetries: 3, delayBetweenTriesMs: 250 },
      msgRetryCounterCache: this.retryCounter,
      getMessage: (key) => this.getMessage(key),
      cachedGroupMetadata: async (jid) => this.groups.get(jid),
      shouldIgnoreJid: libraryIgnoresJid,
    });
    // Before any await: offline messages arrive right after login.
    const early = attachEarlyBuffer(sock.ev as never);
    this.sock = sock;
    sock.ev.on("creds.update", () => {
      if (current() && this.creds === creds) void this.writer.write(creds).catch(() => undefined);
    });
    sock.ev.on("connection.update", (update) => {
      if (!current()) return;
      // In order: a QR, then "open", then "close" of the same socket must not overtake each other.
      this.lifecycle = this.lifecycle
        .then(() => this.onConnection(sock, generation, update))
        .catch((error: Error) => this.host.logger.error({ err: { message: error.message } }, "connection update failed"));
    });
    try {
      await this.lids.load();
    } catch (error) {
      this.host.logger.warn({ err: { message: (error as Error).message } }, "alternate id map not loaded");
    }
    if (!current()) return;
    const dropped = early.takeOver({
      "messages.upsert": (e: { messages: WAMessage[]; type: MessageUpsertType }) => current() && this.enqueue(() => this.onUpsert(e.messages, e.type)),
      "messaging-history.set": (e: { messages: WAMessage[] }) => current() && this.enqueue(() => this.onUpsert(e.messages, "history")),
      "messages.update": (updates: WAMessageUpdate[]) => current() && this.enqueue(() => this.onUpdates(updates)),
      "message-receipt.update": (updates: MessageUserReceiptUpdate[]) => current() && this.enqueue(() => this.onReceipts(updates)),
      "contacts.upsert": (contacts: Contact[]) => current() && this.enqueue(() => this.onContacts(contacts)),
      "contacts.update": (contacts: Partial<Contact>[]) => current() && this.enqueue(() => this.onContacts(contacts)),
      "chats.phoneNumberShare": (e: { lid: string; jid: string }) => current() && this.enqueue(async () => void (await this.lids.record(e.lid, e.jid))),
      "groups.update": (updates: Partial<GroupMetadata>[]) => current() && this.enqueue(() => this.onGroups(updates)),
      call: (calls: WACallEvent[]) => current() && this.enqueue(() => this.onCalls(calls)),
    } as never);
    if (dropped > 0) this.host.logger.warn({ dropped }, "events dropped before the session was ready");
  }

  private async onConnection(sock: WASocket, generation: number, update: Partial<ConnectionState>): Promise<void> {
    if (update.qr) {
      this.qrCount++;
      this.releaseQrWaiters();
      if (this.qrCount > MAX_QR) {
        // Nobody scanned: stop instead of rotating codes forever, and start clean next time.
        this.stopped = true;
        this.generation++;
        this.sock = undefined;
        sock.end(undefined);
        await this.wipe();
        await this.host.setStatus("disconnected", "qr_expired", { disable: true });
        return;
      }
      await this.host.setStatus("pairing", null, { qr: update.qr });
    }
    if (update.connection === "open") {
      this.connected = true;
      this.attempts = 0;
      this.qrCount = 0;
      this.codePairing = false;
      const self = sock.user;
      if (self?.lid) await this.lids.record(self.lid, self.id).catch(() => false);
      await this.host.setStatus("connected", null, { selfExternalId: self?.id ? normalizeJid(self.id) : null });
    }
    if (update.connection === "close") {
      if (generation !== this.generation) return;
      this.sock = undefined;
      this.connected = false;
      if (this.stopped) return;
      const code = statusCodeOf(update.lastDisconnect?.error);
      if (this.codePairing && this.creds && shouldClearPartialCreds(code, this.creds)) {
        this.codePairing = false;
        await this.wipe();
      }
      const action = closeAction(code);
      if (action === "logout") {
        this.stopped = true;
        this.generation++;
        await this.wipe();
        await this.host.setStatus("disconnected", "logged_out", { disable: true });
      } else if (action === "stop") {
        this.stopped = true;
        await this.host.setStatus("disconnected", "replaced");
      } else {
        await this.host.setStatus("connecting", null);
        this.scheduleReconnect();
      }
    }
  }

  private scheduleReconnect(): void {
    clearTimeout(this.timer);
    const ms = reconnectDelayMs(this.attempts++, this.deps.random);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.stopped) return;
      this.connect().catch((error: Error) => {
        this.host.logger.warn({ err: { message: error.message } }, "reconnect failed");
        if (!this.stopped) this.scheduleReconnect();
      });
    }, ms);
    this.timer.unref();
  }

  /** Forgets credentials and keys, after every credential write queued before. */
  private async wipe(): Promise<void> {
    this.creds = undefined;
    await Promise.all([this.writer.clear().catch(() => undefined), this.keys.clear()]);
  }

  private releaseQrWaiters(): void {
    for (const resolve of this.qrWaiters.splice(0)) resolve();
  }

  // ---- inbound --------------------------------------------------------------------------------------------

  /** Events are handled one after another, in arrival order; one failure never stops the rest. */
  private enqueue(task: () => Promise<void>): void {
    this.inbound = this.inbound.then(task).catch((error: Error) => this.host.logger.error({ err: { message: error.message } }, "inbound event failed"));
  }

  /** Resolves when every event and credential write queued so far has been handled (tests and shutdown). */
  async idle(): Promise<void> {
    await Promise.all([this.inbound, this.lifecycle, this.writer.idle()]);
  }

  /**
   * The external id a jid is stored under. A contact may reach us by LID or by phone id; whichever already has an
   * identity on this connection wins, otherwise the phone id when the server told us (so people link by phone),
   * otherwise the jid as it came.
   */
  async chatIdFor(jid: string, phoneJid?: string | null): Promise<string> {
    const normalized = normalizeJid(jid);
    if (!isLid(normalized) && !isPhoneJid(normalized)) return normalized;
    const known = this.chatIds.get(normalized);
    if (known) return known;
    const lid = isLid(normalized) ? normalized : this.lids.lidOf(normalized);
    const phone = isPhoneJid(normalized) ? normalized : (phoneJid && isPhoneJid(phoneJid) ? normalizeJid(phoneJid) : this.lids.phoneOf(normalized));
    const candidates = [phone, lid].filter((c): c is string => !!c);
    const { rows } = await this.db.execute<{ external_id: string }>(
      sql`select external_id from identities where connection_id = ${this.row.id} and external_id in ${candidates}`,
    );
    const existing = new Set(rows.map((r) => r.external_id));
    const chosen = candidates.find((c) => existing.has(c)) ?? phone ?? normalized;
    // Only a decision backed by an existing identity is cached; a new chat is decided again until it exists.
    if (existing.size > 0) for (const c of candidates) this.chatIds.set(c, chosen);
    return chosen;
  }

  private partyFor(externalId: string, extra: Partial<InboundParty> = {}): InboundParty {
    const phoneJid = isPhoneJid(externalId) ? externalId : isLid(externalId) ? this.lids.phoneOf(externalId) : undefined;
    return { externalId, phone: phoneJid ? digitsOf(phoneJid) : null, ...extra };
  }

  async onUpsert(messages: WAMessage[], type: MessageUpsertType | "history"): Promise<void> {
    for (const message of messages) {
      try {
        await this.handleMessage(message, type);
      } catch (error) {
        this.host.logger.error({ id: message.key?.id, err: { message: (error as Error).message } }, "inbound message failed");
      }
    }
  }

  private async handleMessage(message: WAMessage, type: MessageUpsertType | "history"): Promise<void> {
    const key = message.key as WAMessageKey;
    const remoteJid = key?.remoteJid;
    if (!remoteJid || !key.id || ignoreJid(remoteJid)) return;
    // Stubs (revoke notices, encryption notices, "waiting for this message") carry no content.
    if (message.messageStubType && !message.message) return;
    const isGroup = wa.isJidGroup(remoteJid) === true;
    // The chat's phone id: on our own messages the sender fields name us, the recipient field names the chat.
    const chatPhone = key.fromMe ? key.peer_recipient_pn : (key.sender_pn ?? key.participant_pn);
    if (!isGroup && isLid(remoteJid)) await this.lids.record(remoteJid, chatPhone);
    if (isGroup && isLid(key.participant)) await this.lids.record(key.participant, key.participant_pn);

    const normalized = normalize(message.message);
    if (normalized.type === "drop") return;
    const chatId = isGroup ? normalizeJid(remoteJid) : await this.chatIdFor(remoteJid, chatPhone);
    const fromMe = !!key.fromMe;
    // Resolved exactly as a stored message's author, so the server can tell whether an edit or revoke comes from it.
    const authorId = isGroup && !fromMe && key.participant ? await this.chatIdFor(key.participant, key.participant_pn) : null;
    const by = { fromMe, authorExternalId: authorId };
    if (normalized.type === "revoke") return this.host.applyDelete({ chatId, id: normalized.id, by });
    if (normalized.type === "edit") return this.host.applyEdit({ chatId, id: normalized.id, by }, normalized.body, sentAtOf(message.messageTimestamp));

    const chat: InboundParty = isGroup
      ? { externalId: chatId, isGroup: true, displayName: (await this.groupMetadata(chatId))?.subject ?? null }
      : this.partyFor(chatId, fromMe ? {} : { displayName: message.pushName || null });
    const author = authorId ? this.partyFor(authorId, { displayName: message.pushName || null }) : undefined;
    let mediaId: string | null = null;
    // History-sync media is not downloaded: it can be thousands of files, mostly expired on the server.
    if (normalized.media && type !== "history" && !(await this.isStored(chatId, key.id))) mediaId = await this.downloadMedia(normalized.media, chatId);
    const status = STATUS_ACK[message.status ?? -1];
    await this.host.receiveMessage({
      id: key.id,
      chat,
      author,
      fromMe,
      kind: normalized.kind,
      body: normalized.body,
      quotedId: normalized.quotedId,
      mediaId,
      sentAt: sentAtOf(message.messageTimestamp),
      isForwarded: normalized.isForwarded,
      // Only the history sync: messages delivered late ("append", after downtime) were read nowhere and count as unread.
      history: type === "history",
      raw: rawOf(message, normalized.subtype),
      ...(fromMe && status !== undefined && { ack: status }),
    });
    if (!isGroup && !fromMe && type === "notify") void this.refreshPicture(chatId);
  }

  /** A message delivered again (offline replay) is already stored: its file is not downloaded twice. */
  private async isStored(chatId: string, id: string): Promise<boolean> {
    const { rows } = await this.db.execute(
      sql`select 1 from messages m join conversations c on c.id = m.conversation_id join identities i on i.id = c.identity_id
          where i.connection_id = ${this.row.id} and i.external_id = ${chatId} and m.id = ${id}`,
    );
    return rows.length > 0;
  }

  private async downloadMedia(media: MediaSpec, chatId: string): Promise<string | null> {
    try {
      const source = await this.deps.download(media.content, media.type);
      const stored = await this.host.storeMedia(withIdleTimeout(source, MEDIA_IDLE_MS), {
        chatId,
        mime: media.mime,
        name: media.name,
        width: media.width,
        height: media.height,
        durationMs: media.durationMs,
      });
      return stored.mediaId;
    } catch (error) {
      // The message is still stored, without its file.
      this.host.logger.warn({ err: { message: (error as Error).message } }, "media not downloaded");
      return null;
    }
  }

  async onUpdates(updates: WAMessageUpdate[]): Promise<void> {
    for (const { key, update } of updates) {
      const ack = STATUS_ACK[update.status ?? -1];
      if (key.fromMe && key.remoteJid && key.id && ack !== undefined && !ignoreJid(key.remoteJid)) await this.moveAck(key, ack);
    }
  }

  async onReceipts(updates: MessageUserReceiptUpdate[]): Promise<void> {
    for (const { key, receipt } of updates) {
      const ack = receipt.playedTimestamp ? 5 : receipt.readTimestamp ? 4 : receipt.receiptTimestamp ? 3 : undefined;
      if (key.fromMe && key.remoteJid && key.id && ack !== undefined && !ignoreJid(key.remoteJid)) await this.moveAck(key, ack);
    }
  }

  /** Forward only, one receipt per message at a time: receipts arrive out of order and in bursts. */
  private async moveAck(key: proto.IMessageKey, ack: number): Promise<void> {
    const chatId = wa.isJidGroup(key.remoteJid!) ? normalizeJid(key.remoteJid!) : await this.chatIdFor(key.remoteJid!);
    const lockKey = `${chatId}\n${key.id}`;
    const previous = this.ackLocks.get(lockKey) ?? Promise.resolve();
    const run = previous.then(async () => {
      if ((this.acks.get(lockKey) ?? 0) >= ack) return;
      await this.host.updateAck({ chatId, id: key.id! }, ack);
      this.acks.set(lockKey, ack);
    });
    const settled = run.catch((error: Error) => this.host.logger.warn({ err: { message: error.message } }, "ack not stored"));
    this.ackLocks.set(lockKey, settled);
    await settled;
    if (this.ackLocks.get(lockKey) === settled) this.ackLocks.delete(lockKey);
  }

  private async onContacts(contacts: Partial<Contact>[]): Promise<void> {
    for (const contact of contacts) {
      const ids = [contact.id, contact.lid, contact.jid].filter((id): id is string => !!id);
      await this.lids.record(ids.find(isLid), ids.find(isPhoneJid)).catch(() => false);
    }
  }

  private async onGroups(updates: Partial<GroupMetadata>[]): Promise<void> {
    for (const update of updates) {
      if (!update.id) continue;
      const cached = this.groups.get(update.id);
      if (cached) this.groups.set(update.id, { ...cached, ...update });
      if (update.subject) await this.host.upsertIdentity({ externalId: normalizeJid(update.id), isGroup: true, displayName: update.subject });
    }
  }

  /** Calls are not answered or rejected: an incoming call is stored as a notice ("call" system message). */
  private async onCalls(calls: WACallEvent[]): Promise<void> {
    for (const call of calls) {
      if (call.status !== "offer") continue;
      const isGroup = !!call.isGroup && !!call.groupJid;
      const chatId = isGroup ? normalizeJid(call.groupJid!) : await this.chatIdFor(call.chatId || call.from);
      await this.host.receiveMessage({
        id: `call-${call.id}`,
        chat: isGroup ? { externalId: chatId, isGroup: true } : this.partyFor(chatId),
        author: isGroup ? this.partyFor(await this.chatIdFor(call.from)) : undefined,
        fromMe: false,
        kind: "system",
        body: null,
        sentAt: call.date instanceof Date ? call.date : new Date(),
        raw: { subtype: "call", video: !!call.isVideo },
      });
    }
  }

  private async groupMetadata(jid: string): Promise<GroupMetadata | undefined> {
    const cached = this.groups.get(jid);
    if (cached) return cached;
    try {
      const metadata = await this.sock?.groupMetadata(jid);
      if (metadata) this.groups.set(jid, metadata);
      return metadata;
    } catch {
      return undefined;
    }
  }

  /** Lazily, at most once per process and chat, and only when the stored picture is missing or a week old. */
  private async refreshPicture(chatId: string): Promise<void> {
    if (this.picturesChecked.has(chatId)) return;
    this.picturesChecked.add(chatId);
    try {
      const { rows } = await this.db.execute<{ avatar_media_id: string | null; checked: string | null }>(
        sql`select avatar_media_id, metadata->>'pictureCheckedAt' as checked from identities where connection_id = ${this.row.id} and external_id = ${chatId}`,
      );
      const checked = rows[0]?.checked ? Date.parse(rows[0].checked) : 0;
      if (rows[0]?.avatar_media_id && Date.now() - checked < PICTURE_REFRESH_MS) return;
      // Throws when there is no picture or it is private: that is "no picture", not an error.
      const url = await this.sock?.profilePictureUrl(chatId, "preview").catch(() => undefined);
      let avatarMediaId: string | undefined;
      if (url) avatarMediaId = (await this.host.storeMedia(withIdleTimeout(await this.deps.fetchPicture(url), MEDIA_IDLE_MS), { chatId, mime: "image/jpeg" })).mediaId;
      await this.host.upsertIdentity({ externalId: chatId, avatarMediaId, metadata: { pictureCheckedAt: new Date().toISOString() } });
    } catch (error) {
      this.host.logger.debug({ err: { message: (error as Error).message } }, "profile picture not refreshed");
    }
  }

  /** The library asks for a sent message when a recipient could not decrypt it and asks for it again. */
  async getMessage(key: proto.IMessageKey): Promise<proto.IMessage | undefined> {
    if (!key.id) return undefined;
    const cached = this.sent.get(key.id);
    if (cached) return cached;
    const { rows } = await this.db.execute<{ raw: string | null; body: string | null; kind: string }>(
      sql`select m.raw::text as raw, m.body, m.kind from messages m join conversations c on c.id = m.conversation_id
          where c.connection_id = ${this.row.id} and m.id = ${key.id} and m.from_me limit 1`,
    );
    const row = rows[0];
    if (!row) return undefined;
    const raw = row.raw ? fromJson<{ message?: proto.IMessage }>(row.raw) : null;
    if (raw?.message) return wa.proto.Message.fromObject(raw.message);
    // A send whose answer was lost (stored as uncertain) has no protocol message: only a text can be rebuilt.
    return row.kind === "text" && row.body ? { conversation: toWhatsAppMarkup(row.body) } : undefined;
  }

  // ---- outbound -------------------------------------------------------------------------------------------

  private live(): WASocket {
    if (!this.sock || !this.connected) throw new ChannelRejectedError("WhatsApp is not connected", "not_connected");
    return this.sock;
  }

  /** Replies go to the id the contact writes from: a phone id with a known LID is sent to the LID. */
  sendJid(target: SendTarget): string {
    return target.isGroup || !isPhoneJid(target.chatId) ? target.chatId : (this.lids.lidOf(target.chatId) ?? target.chatId);
  }

  /** A stored message as the library needs it to quote, react to, edit, delete or mark it read. */
  private async storedMessage(target: SendTarget, id: string): Promise<WAMessage> {
    const { rows } = await this.db.execute<{ from_me: boolean; raw: string | null; body: string | null }>(
      sql`select from_me, raw::text as raw, body from messages where conversation_id = ${target.conversationId} and id = ${id}`,
    );
    const row = rows[0];
    const raw = row?.raw ? fromJson<{ key?: WAMessageKey; message?: proto.IMessage }>(row.raw) : null;
    const key: WAMessageKey = raw?.key ?? { remoteJid: this.sendJid(target), fromMe: row?.from_me ?? true, id };
    return { key, message: raw?.message ?? { conversation: row?.body ?? "" } } as WAMessage;
  }

  private async send(target: SendTarget, content: AnyMessageContent, quotedId?: string): Promise<SentMessage> {
    const sock = this.live();
    const quoted = quotedId ? await this.storedMessage(target, quotedId) : undefined;
    const jid = this.sendJid(target);
    let sent: WAMessage | undefined;
    try {
      sent = await sock.sendMessage(jid, content, quoted ? { quoted } : undefined);
    } catch (error) {
      // The recipient's device keys could not be fetched: nothing left, so this is certainly not sent.
      if ((error as { phPreStanza?: boolean }).phPreStanza) throw new ChannelRejectedError((error as Error).message, "pre_stanza");
      throw error;
    }
    if (!sent?.key.id) throw new Error("WhatsApp returned no message id");
    if (sent.message) this.sent.set(sent.key.id, sent.message);
    // Stored with the message, so a resend request after the cache expired can still be answered (media too).
    return { id: sent.key.id, raw: rawOf(sent) };
  }

  sendText(target: SendTarget, text: string, quotedId?: string): Promise<SentMessage> {
    // linkPreview null: undefined would make the library fetch the link itself.
    return this.send(target, { text: toWhatsAppMarkup(text), linkPreview: null }, quotedId);
  }

  async sendMedia(target: SendTarget, media: OutgoingMedia, caption?: string, quotedId?: string): Promise<SentMessage> {
    this.live();
    const text = caption ? toWhatsAppMarkup(caption) : undefined;
    const tools = this.deps.tools;
    const asDocument = () => this.send(target, { document: { url: media.path }, mimetype: media.mime, fileName: media.name, caption: text }, quotedId);
    const image = (path: string, mimetype: string) => this.send(target, { image: { url: path }, caption: text, mimetype }, quotedId);
    const video = async (path: string, mimetype: string, extra: { gifPlayback?: boolean } = {}) => {
      const info = await tools.probeVideo(path);
      return this.send(
        target,
        {
          video: { url: path },
          caption: text,
          mimetype,
          ...extra,
          ...(info?.width && info.height && { width: info.width, height: info.height }),
          ...(info?.durationMs && { seconds: Math.round(info.durationMs / 1000) }),
        } as AnyMessageContent,
        quotedId,
      );
    };
    /** A converted temporary file is sent and removed; no conversion (no ffmpeg) sends the original as a document. */
    const converted = async (path: string | null, sendIt: (path: string) => Promise<SentMessage>) => {
      if (!path) return asDocument();
      try {
        return await sendIt(path);
      } finally {
        await rm(path, { force: true });
      }
    };
    if (media.kind === "image") {
      // WhatsApp shows only JPEG and PNG as images (HEIC, AVIF... arrive broken) and plays a GIF as a looping mp4.
      if (IMAGE_AS_IS.test(media.mime)) return image(media.path, media.mime);
      if (/^image\/gif$/i.test(media.mime)) return converted(await tools.gifToVideo(media.path), (path) => video(path, "video/mp4", { gifPlayback: true }));
      return converted(await tools.toJpeg(media.path), (path) => image(path, "image/jpeg"));
    }
    if (media.kind === "sticker") return this.send(target, { sticker: { url: media.path }, mimetype: media.mime }, quotedId);
    if (media.kind === "video") return video(media.path, media.mime);
    if (media.kind === "audio") {
      return converted(await tools.toVoiceNote(media.path), (path) => this.send(target, { audio: { url: path }, ptt: true, mimetype: "audio/ogg; codecs=opus" }, quotedId));
    }
    return asDocument();
  }

  async sendReaction(target: SendTarget, messageId: string, emoji: string): Promise<void> {
    const { key } = await this.storedMessage(target, messageId);
    await this.live().sendMessage(this.sendJid(target), { react: { text: emoji, key } });
  }

  async editMessage(target: SendTarget, messageId: string, text: string): Promise<void> {
    const { key } = await this.storedMessage(target, messageId);
    await this.live().sendMessage(this.sendJid(target), { text: toWhatsAppMarkup(text), edit: key, linkPreview: null });
  }

  async deleteMessage(target: SendTarget, messageId: string): Promise<void> {
    const { key } = await this.storedMessage(target, messageId);
    await this.live().sendMessage(this.sendJid(target), { delete: key });
  }

  async sendTyping(target: SendTarget, state: "composing" | "recording" | "paused"): Promise<void> {
    const sock = this.live();
    const jid = this.sendJid(target);
    await sock.sendPresenceUpdate(state, jid);
    // "paused" alone leaves the account shown online; going back to unavailable keeps phone notifications.
    if (state === "paused") await sock.sendPresenceUpdate("unavailable");
  }

  /** Only when the owner reads in Philotes: opening a conversation alone sends nothing. */
  async markRead(target: SendTarget, messageIds: string[]): Promise<void> {
    const sock = this.live();
    const keys = await Promise.all(messageIds.map(async (id) => (await this.storedMessage(target, id)).key));
    await sock.readMessages(keys.filter((key) => !key.fromMe));
  }

  /** The library's own block call is refused by the server: the item needs the LID, plus the phone id when blocking. */
  async setBlocked(target: SendTarget, blocked: boolean): Promise<void> {
    const sock = this.live();
    const lid = isLid(target.chatId) ? target.chatId : this.lids.lidOf(target.chatId);
    const phone = isPhoneJid(target.chatId) ? target.chatId : this.lids.phoneOf(target.chatId);
    if (!lid) return sock.updateBlockStatus(target.chatId, blocked ? "block" : "unblock");
    const attrs: Record<string, string> = { action: blocked ? "block" : "unblock", jid: lid };
    if (blocked && phone) attrs.pn_jid = phone;
    await sock.query({ tag: "iq", attrs: { xmlns: "blocklist", to: wa.S_WHATSAPP_NET, type: "set" }, content: [{ tag: "item", attrs }] });
  }

  /** A typed number becomes the id the server answers for it; the Brazilian ninth digit is tried both ways, never assumed. */
  async resolveAddress(address: string): Promise<{ externalId: string; phone: string | null } | null> {
    const trimmed = address.trim();
    if (wa.isJidGroup(trimmed) || isLid(trimmed)) return { externalId: normalizeJid(trimmed), phone: null };
    const variants = phoneVariants(trimmed);
    if (variants.length === 0) return null;
    const sock = this.live();
    for (const digits of variants) {
      const [found] = (await sock.onWhatsApp(`${digits}@s.whatsapp.net`)) ?? [];
      if (found?.exists && found.jid) {
        const jid = normalizeJid(found.jid);
        if (typeof found.lid === "string") await this.lids.record(found.lid, jid).catch(() => false);
        return { externalId: await this.chatIdFor(jid), phone: digitsOf(jid) };
      }
    }
    return null;
  }
}
