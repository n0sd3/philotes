// One connection's Matrix client: its account, the /sync loop and the room state the sends need. The cursor is saved
// only after a batch went through in full, so a failure never loses an event; replays are harmless because the host
// is idempotent by event id and an edit to the same text records nothing.
import type { ConnectionStatus } from "@philotes/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { MatrixConfig } from "../../config.js";
import { conversations, identities, messages } from "../../db/schema.js";
import type { ChannelHost, ConnectionRow, InboundParty } from "../types.js";
import { DeadLetters } from "./deadLetter.js";
import {
  type HttpRequest,
  isInfraFailure,
  isTokenRefused,
  MatrixHttpError,
  passwordLogin,
  provision,
  type Provisioning,
  registerOrLogin,
  request,
  userIdOf,
} from "./http.js";
import { type Converted, convertEvent, type DropLevel, type EventContext, type MatrixEvent } from "./inbound.js";
import { LoginMachine, type WhoAmI } from "./login.js";
import { downloadInto, isMxc } from "./media.js";
import { ghostId, isBridgeBot, MATRIX_LIMITS, type Network } from "./networks.js";
import {
  chatKeyOf,
  describeRoom,
  groupName,
  handleOfIdentifiers,
  isPlaceholderName,
  mapRoom,
  phoneOfIdentifiers,
  type Profile,
  profileOf,
  type RoomDescriptor,
} from "./rooms.js";

type EphemeralEvent = { type: string; content?: Record<string, unknown> };
type JoinedRoom = {
  state?: { events?: MatrixEvent[] };
  timeline?: { events?: MatrixEvent[]; limited?: boolean; prev_batch?: string };
  ephemeral?: { events?: EphemeralEvent[] };
};
export type SyncResponse = {
  next_batch?: string;
  rooms?: {
    join?: Record<string, JoinedRoom>;
    invite?: Record<string, { invite_state?: { events?: MatrixEvent[] } }>;
    leave?: Record<string, unknown>;
  };
};

const FILTER = JSON.stringify({ room: { timeline: { limit: 100 } } });
/** How many times a finished login asks the bridge to confirm it, MATRIX_LIMITS.retryMs apart. */
const LOGIN_CONFIRM_ATTEMPTS = 3;

type BridgeAccount = { loggedIn: boolean; selfGhost: string | null; account: string | null; whoami: WhoAmI };

export class MatrixConnection {
  readonly id: string;
  readonly userId: string;
  readonly log: FastifyBaseLogger;
  readonly deadLetters: DeadLetters;
  readonly login: LoginMachine;
  token = "";
  selfGhost: string | null;
  /** Chat key (ghost id, or room id for groups) → the room sends go to. */
  readonly rooms = new Map<string, string>();
  readonly descriptors = new Map<string, RoomDescriptor>();
  /** Room → newest event not sent by our user (orphan portals). */
  readonly remoteTs = new Map<string, number>();
  /** Room → last incoming event: what a read receipt points at when the owner replies. */
  readonly lastIncoming = new Map<string, string>();
  readonly profiles = new Map<string, Profile>();
  readonly creating = new Map<string, Promise<unknown>>();
  /** Room → newest event handled by this process (gap recovery stops there). */
  private readonly newestHandled = new Map<string, { ts: number; id: string | undefined }>();
  /** Chat key → when its identity (name, avatar) was last refreshed, and with what. */
  private readonly identityChecked = new Map<string, { at: number; signature: string }>();
  /** Ghost → when the network handle was looked for. */
  private readonly handleTried = new Map<string, number>();
  private readonly aborter = new AbortController();
  private cursor: string | null;
  private status: ConnectionStatus = "connecting";
  private loop: Promise<void> | null = null;
  private renewing: Promise<void> | null = null;
  private stopped = false;

  constructor(
    readonly matrix: MatrixConfig,
    readonly network: Network,
    private readonly secretKey: string,
    row: ConnectionRow,
    readonly host: ChannelHost,
  ) {
    this.id = row.id;
    this.userId = userIdOf(row.id, matrix.serverName);
    this.cursor = row.syncCursor;
    this.selfGhost = row.selfExternalId;
    this.log = host.logger.child({ channel: network.channel });
    this.deadLetters = new DeadLetters(host.db, row.id, this.log);
    this.login = new LoginMachine({
      provisioning: this.provisioning(),
      log: this.log,
      onChange: () => {
        if (!this.stopped) this.host.loginChanged?.();
      },
      onDone: () => this.afterLogin(),
      connected: () => this.connected,
    });
  }

  provisioning(): Provisioning {
    return { matrix: this.matrix, network: this.network, userId: this.userId };
  }

  session(): { homeserverUrl: string; token: string; signal: AbortSignal } {
    return { homeserverUrl: this.matrix.homeserverUrl, token: this.token, signal: this.aborter.signal };
  }

  eventContext(): EventContext {
    return { network: this.network, userId: this.userId, selfGhost: this.selfGhost };
  }

  /** A client-server call with this account's token; a refused token gets one password login, then one retry. */
  async api<T>(req: Omit<HttpRequest, "base" | "token" | "signal">): Promise<T> {
    const call = () => request<T>({ ...req, base: this.matrix.homeserverUrl, token: this.token, signal: this.aborter.signal });
    try {
      return await call();
    } catch (error) {
      if (!isTokenRefused(error) || this.stopped) throw error;
      await this.renewToken();
      return call();
    }
  }

  /** Resolves after `ms`, or at once when the connection stops. */
  sleep(ms: number): Promise<void> {
    const signal = this.aborter.signal;
    return new Promise((resolve) => {
      if (signal.aborted) return resolve();
      const timer = setTimeout(done, ms);
      function done() {
        clearTimeout(timer);
        // `once` removes it only on abort: a sleep that ran out must not leave it behind.
        signal.removeEventListener("abort", done);
        resolve();
      }
      signal.addEventListener("abort", done, { once: true });
    });
  }

  private account() {
    return { matrix: this.matrix, connectionId: this.id, secretKey: this.secretKey, signal: this.aborter.signal };
  }

  private renewToken(): Promise<void> {
    this.renewing ??= (async () => {
      try {
        this.token = await passwordLogin(this.account());
        await this.host.saveSecret(this.token);
      } catch (error) {
        if (!isInfraFailure(error)) await this.authFailed();
        throw error;
      } finally {
        this.renewing = null;
      }
    })();
    return this.renewing;
  }

  /** The account cannot log in (another SECRET_KEY, a removed account): nothing to retry. */
  private async authFailed(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.aborter.abort();
    this.log.error("matrix account refused; connection disabled");
    await this.host.setStatus("error", "matrix_auth_failed", { disable: true }).catch(() => undefined);
  }

  private async setStatus(status: ConnectionStatus, detail: string | null, selfGhost?: string | null): Promise<void> {
    if (this.stopped) return;
    await this.host.setStatus(status, detail, selfGhost === undefined ? undefined : { selfExternalId: selfGhost });
  }

  // ---- Start and stop ----

  async start(): Promise<void> {
    await this.host.setStatus("connecting");
    let first: SyncResponse;
    let bridge: BridgeAccount;
    try {
      const stored = await this.host.loadSecret();
      if (stored) this.token = stored;
      else {
        this.token = await registerOrLogin(this.account());
        await this.host.saveSecret(this.token);
      }
      await this.deadLetters.rehydrate().catch((error: Error) => this.log.warn({ err: { message: error.message } }, "matrix dead letters not read"));
      first = await this.firstSync();
    } catch (error) {
      if (this.stopped) throw error;
      if (isInfraFailure(error)) await this.setStatus("error", "matrix_unreachable");
      else await this.authFailed();
      throw error;
    }
    try {
      bridge = await this.bridgeAccount();
    } catch (error) {
      if (!this.stopped) await this.setStatus("error", "bridge_unreachable");
      throw error;
    }
    this.login.setFlows(bridge.whoami);
    this.applySelfGhost(bridge.selfGhost);
    // After whoami, so the own-account ghost is known before rooms are described.
    await this.processBatch(first, true);
    this.status = bridge.loggedIn ? "connected" : "pairing";
    await this.setStatus(this.status, null, bridge.loggedIn ? bridge.selfGhost : undefined);
    this.loop = this.run().catch((error: Error) => this.log.error({ err: { message: error.message } }, "matrix sync loop crashed"));
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.aborter.abort();
    this.login.cancel();
    await this.loop;
  }

  /** After a restart the room map is empty and an incremental sync does not repeat membership: full_state rebuilds it. */
  private async firstSync(): Promise<SyncResponse> {
    const sync = () =>
      this.api<SyncResponse>({
        path: "/_matrix/client/v3/sync",
        query: { timeout: "0", filter: FILTER, since: this.cursor ?? undefined, full_state: this.cursor ? "true" : undefined },
        timeoutMs: MATRIX_LIMITS.syncTimeoutMs + MATRIX_LIMITS.syncMarginMs,
      });
    try {
      return await sync();
    } catch (error) {
      if (!this.cursor || !(error instanceof MatrixHttpError) || error.status === null || error.status >= 500 || error.status === 429) throw error;
      // The server refuses the cursor (too old, another server): start over rather than stay stuck.
      this.log.warn({ err: { message: error.message } }, "matrix sync cursor refused; syncing from scratch");
      await this.host.saveCursor(null);
      this.cursor = null;
      return sync();
    }
  }

  /** Whether the network account is logged in on the bridge, and our own account's ghost. */
  async bridgeAccount(): Promise<BridgeAccount> {
    if (this.network.api === "v1") {
      const ping = await this.login.ping();
      const id = typeof ping?.id === "string" && /^\d+$/.test(ping.id) ? ping.id : null;
      return {
        loggedIn: !!ping?.logged_in,
        selfGhost: id ? ghostId(this.network, id, this.matrix.serverName) : null,
        account: typeof ping?.username === "string" ? ping.username : null,
        whoami: {},
      };
    }
    const whoami = await this.login.whoami();
    // The login's id on the network is the own ghost's suffix (not the step's login_id, which names the process).
    const login = (whoami.logins ?? []).find((l) => typeof l.id === "string" && l.id);
    return {
      loggedIn: !!login,
      selfGhost: login ? ghostId(this.network, login.id!, this.matrix.serverName) : null,
      account: login?.name || null,
      whoami,
    };
  }

  /**
   * The login dialog finished: go "connected" only once the bridge itself reports the login (and with it the own
   * ghost), asking a few times; otherwise throw, so the dialog shows an error. The running loop picks up the portals.
   */
  private async afterLogin(): Promise<string | null> {
    for (let attempt = 1; ; attempt++) {
      let failure: unknown = new Error("The bridge does not report the login");
      try {
        const bridge = await this.bridgeAccount();
        if (bridge.loggedIn) {
          this.login.setFlows(bridge.whoami);
          this.applySelfGhost(bridge.selfGhost);
          if (this.stopped) throw new Error("The connection stopped");
          await this.host.setStatus("connected", null, { selfExternalId: bridge.selfGhost });
          this.status = "connected";
          return bridge.account;
        }
      } catch (error) {
        if (!isInfraFailure(error)) throw error;
        failure = error;
      }
      if (attempt >= LOGIN_CONFIRM_ATTEMPTS || this.stopped) throw failure;
      await this.sleep(MATRIX_LIMITS.retryMs);
    }
  }

  /** Whether this connection already counts as logged in (status "connected"). */
  get connected(): boolean {
    return this.status === "connected";
  }

  /** The own ghost is never a participant: rooms described before it was known are corrected. */
  private applySelfGhost(selfGhost: string | null): void {
    if (!selfGhost || selfGhost === this.selfGhost) {
      this.selfGhost = selfGhost ?? this.selfGhost;
      return;
    }
    this.selfGhost = selfGhost;
    for (const [roomId, room] of this.descriptors) {
      if (!room.participants.some((p) => p.mxid === selfGhost)) continue;
      const participants = room.participants.filter((p) => p.mxid !== selfGhost);
      if (participants.length === 0) {
        this.forgetRoom(roomId);
        continue;
      }
      // Still a live room: only its key changes, so its timestamps and receipt stay.
      this.unroute(roomId);
      const corrected = { ...room, participants, isGroup: participants.length > 1 };
      this.descriptors.set(roomId, corrected);
      this.rooms.set(chatKeyOf(corrected), roomId);
    }
  }

  /** No chat sends to this room any more. */
  private unroute(roomId: string): void {
    for (const [key, room] of this.rooms) if (room === roomId) this.rooms.delete(key);
  }

  private forgetRoom(roomId: string): void {
    this.descriptors.delete(roomId);
    this.unroute(roomId);
    this.lastIncoming.delete(roomId);
    this.remoteTs.delete(roomId);
    this.newestHandled.delete(roomId);
  }

  // ---- The loop ----

  private async run(): Promise<void> {
    let failures = 0;
    let demoted = false;
    while (!this.stopped) {
      let batch: SyncResponse;
      try {
        batch = await this.api<SyncResponse>({
          path: "/_matrix/client/v3/sync",
          query: { since: this.cursor ?? undefined, timeout: String(MATRIX_LIMITS.syncTimeoutMs), filter: FILTER },
          timeoutMs: MATRIX_LIMITS.syncTimeoutMs + MATRIX_LIMITS.syncMarginMs,
        });
      } catch (error) {
        if (this.stopped) return;
        if (isInfraFailure(error)) {
          failures++;
          if (failures >= MATRIX_LIMITS.failuresBeforeDemotion && !demoted) {
            demoted = true;
            await this.setStatus("connecting", "matrix_unreachable").catch(() => undefined);
          }
          this.log.warn({ err: { message: (error as Error).message }, failures }, "matrix sync failed");
          await this.sleep(Math.min(MATRIX_LIMITS.retryMs * 2 ** Math.min(failures - 1, 20), MATRIX_LIMITS.backoffMaxMs));
          continue;
        }
        this.log.warn({ err: { message: (error as Error).message } }, "matrix sync refused");
        if (this.cursor && error instanceof MatrixHttpError && !isTokenRefused(error)) {
          await this.host.saveCursor(null).catch(() => undefined);
          this.cursor = null;
        }
        await this.sleep(MATRIX_LIMITS.retryMs);
        continue;
      }
      failures = 0;
      if (demoted) {
        demoted = false;
        await this.setStatus(this.status, null).catch(() => undefined);
      }
      if (!(await this.processBatch(batch, false)) && !this.stopped) await this.sleep(MATRIX_LIMITS.retryMs);
    }
  }

  /** Handles one batch; true when it went through in full and the cursor moved past it. */
  private async processBatch(batch: SyncResponse, first: boolean): Promise<boolean> {
    const incremental = this.cursor !== null;
    let ok = true;
    const drops = new Map<string, { count: number; level: Exclude<DropLevel, null> }>();
    // Rooms we left (logout cleanup, kicked): sends must not go there any more.
    for (const roomId of Object.keys(batch.rooms?.leave ?? {})) this.forgetRoom(roomId);
    for (const [roomId, invite] of Object.entries(batch.rooms?.invite ?? {})) {
      if (this.stopped) return false;
      if (!(await this.acceptInvite(roomId, invite.invite_state?.events ?? []))) ok = false;
    }
    for (const [roomId, room] of Object.entries(batch.rooms?.join ?? {})) {
      if (this.stopped) return false;
      try {
        if (!(await this.handleRoom(roomId, room, incremental, drops))) ok = false;
      } catch (error) {
        ok = false;
        this.log.error({ err: { message: (error as Error).message } }, "matrix room not handled");
      }
    }
    if (drops.size > 0) {
      const dropped = Object.fromEntries([...drops].map(([reason, d]) => [reason, d.count]));
      const level = [...drops.values()].some((d) => d.level === "warn") ? "warn" : "info";
      this.log[level]({ dropped }, "matrix events dropped");
    }
    if (!ok || this.stopped || !batch.next_batch) return false;
    if (batch.next_batch !== this.cursor || first) {
      try {
        await this.host.saveCursor(batch.next_batch);
      } catch (error) {
        this.log.warn({ err: { message: (error as Error).message } }, "matrix sync cursor not saved");
        return false;
      }
      this.cursor = batch.next_batch;
    }
    return true;
  }

  /** Portals arrive as invites from a ghost of this network; the bridge bot's invites (spaces) are ignored. */
  private async acceptInvite(roomId: string, events: MatrixEvent[]): Promise<boolean> {
    const inviter = events.find((e) => e.type === "m.room.member" && e.state_key === this.userId)?.sender ?? "";
    if (!inviter.startsWith(this.network.ghostPrefix) || isBridgeBot(inviter)) return true;
    try {
      await this.api({ method: "POST", path: "/_matrix/client/v3/join/{room}", params: { room: roomId }, body: {} });
      return true;
    } catch (error) {
      this.log.warn({ err: { message: (error as Error).message } }, "matrix invite not accepted");
      // An invite is delivered once: an infrastructure failure must not let the cursor pass it.
      return !isInfraFailure(error);
    }
  }

  private async handleRoom(roomId: string, room: JoinedRoom, incremental: boolean, drops: Map<string, { count: number; level: "warn" | "info" }>): Promise<boolean> {
    let ok = true;
    const timeline = room.timeline?.events ?? [];
    let events = timeline;
    if (room.timeline?.limited && incremental && room.timeline.prev_batch) {
      const recovered = await this.recoverGap(roomId, room.timeline.prev_batch);
      if (recovered === null) ok = false;
      else events = [...recovered, ...timeline];
    }
    const ctx = this.eventContext();
    const previous = this.descriptors.get(roomId);
    const current = describeRoom(roomId, [...(room.state?.events ?? []), ...timeline], ctx, previous);
    if (previous && !previous.isGroup && current?.isGroup) this.log.warn("a one-to-one room became a group; its messages now go to a new group conversation");
    // The batch that empties a room is still handled against the room as it was (kept until it went through, so a
    // retry of the batch sees it too); then the room is forgotten.
    if (current) this.descriptors.set(roomId, current);
    const descriptor = current ?? previous;
    if (!descriptor) return ok;
    const key = chatKeyOf(descriptor);
    // The old one-to-one chat must not send into the group it became, nor into an emptied room.
    if (previous && (!current || chatKeyOf(previous) !== key) && this.rooms.get(chatKeyOf(previous)) === roomId) this.rooms.delete(chatKeyOf(previous));
    const done = (handled: boolean) => {
      if (handled && !current) this.forgetRoom(roomId);
      return handled;
    };
    const newest = timeline.reduce((max, e) => (e.sender !== this.userId && typeof e.origin_server_ts === "number" ? Math.max(max, e.origin_server_ts) : max), 0);
    if (current && newest > (this.remoteTs.get(roomId) ?? 0)) this.remoteTs.set(roomId, newest);
    try {
      if (current) await mapRoom(this, key, roomId);
    } catch {
      ok = false;
    }
    await this.handleEphemeral(key, descriptor, room.ephemeral?.events ?? []);

    const converted: Array<{ event: MatrixEvent; result: Converted }> = [];
    for (const event of events) {
      const result = convertEvent(event, ctx);
      if (result.type !== "drop") converted.push({ event, result });
      else if (result.level) {
        const entry = drops.get(result.reason);
        if (entry) entry.count++;
        else drops.set(result.reason, { count: 1, level: result.level });
      }
    }
    if (converted.length === 0) return done(ok);
    await this.refreshIdentity(key, descriptor);
    for (const { event, result } of converted) {
      if (this.stopped) return false;
      if (this.deadLetters.isQuarantined(event.event_id)) continue;
      try {
        await this.apply(key, roomId, descriptor, event, result);
        // At equal times the later event wins: gap recovery stops at this very event.
        if (typeof event.origin_server_ts === "number" && event.origin_server_ts >= (this.newestHandled.get(roomId)?.ts ?? 0)) {
          this.newestHandled.set(roomId, { ts: event.origin_server_ts, id: event.event_id });
        }
        await this.deadLetters.clear(event.event_id);
      } catch (error) {
        if (this.stopped) return false;
        const infra = isInfraFailure(error);
        // Infrastructure only holds the cursor; anything else counts toward quarantine and holds it until then.
        const quarantined = !infra && (await this.deadLetters.recordFailure(event.event_id, roomId, error));
        if (!quarantined) ok = false;
        this.log.error({ eventId: event.event_id, infra, err: { message: (error as Error).message } }, "matrix event failed");
      }
    }
    return done(ok);
  }

  /** A `limited` timeline left events out: page back from prev_batch, oldest first. Null = infrastructure failure. */
  private async recoverGap(roomId: string, from: string): Promise<MatrixEvent[] | null> {
    const collected: MatrixEvent[] = [];
    const stopAt = this.newestHandled.get(roomId);
    let token = from;
    try {
      for (let page = 0; page < MATRIX_LIMITS.gapPages; page++) {
        const body = await this.api<{ chunk?: MatrixEvent[]; end?: string }>({
          path: "/_matrix/client/v3/rooms/{room}/messages",
          params: { room: roomId },
          query: { dir: "b", from: token, limit: "100" },
        });
        for (const event of body.chunk ?? []) {
          // Times are in milliseconds and not unique: an event as old as the last one handled may still be new.
          if (stopAt && (event.event_id === stopAt.id || (event.origin_server_ts ?? 0) < stopAt.ts)) return collected.reverse();
          collected.push(event);
        }
        if (!body.end || !body.chunk?.length) return collected.reverse();
        token = body.end;
      }
    } catch (error) {
      if (isInfraFailure(error)) return null;
      this.log.warn({ err: { message: (error as Error).message } }, "matrix gap not recovered");
      return collected.reverse();
    }
    this.log.warn({ pages: MATRIX_LIMITS.gapPages }, "matrix gap longer than the recovery limit; older events were left behind");
    return collected.reverse();
  }

  private chatParty(key: string, room: RoomDescriptor): InboundParty {
    if (room.isGroup) return { externalId: key, isGroup: true, displayName: groupName(room) };
    const ghost = room.participants[0]!;
    const profile = this.profiles.get(ghost.mxid);
    return { externalId: key, displayName: isPlaceholderName(ghost.name, ghost.mxid) ? (profile?.name ?? null) : ghost.name };
  }

  private async apply(key: string, roomId: string, room: RoomDescriptor, event: MatrixEvent, result: Converted): Promise<void> {
    if (result.type === "drop") return;
    const author = room.isGroup && event.sender && !result.fromMe ? event.sender : null;
    if (result.type === "edit") {
      await this.host.applyEdit({ chatId: key, id: result.targetId, by: { fromMe: result.fromMe, authorExternalId: author } }, result.body, result.editedAt);
      return;
    }
    if (result.type === "delete") {
      await this.host.applyDelete({ chatId: key, id: result.targetId, by: { fromMe: result.fromMe, authorExternalId: author } });
      return;
    }
    if (!result.fromMe && result.kind !== "reaction") this.lastIncoming.set(roomId, result.id);
    let mediaId: string | null = null;
    // A replayed event (restart, held cursor, gap) is stored already: its file must not be downloaded again.
    if (result.media && isMxc(result.media.mxc) && !(await this.alreadyStored(key, result.id))) {
      try {
        mediaId = (await downloadInto(this.session(), this.host, result.media.mxc, { chatId: key, mime: result.media.mime, name: result.media.name })).mediaId;
      } catch (error) {
        if (isInfraFailure(error)) throw error;
        // Gone or too large: the message is kept with what the file was.
        this.log.warn({ eventId: result.id, err: { message: (error as Error).message } }, "matrix media not stored");
      }
    }
    const authorName = author ? room.participants.find((p) => p.mxid === author)?.name : undefined;
    await this.host.receiveMessage({
      id: result.id,
      chat: this.chatParty(key, room),
      ...(author && { author: { externalId: author, displayName: authorName && !isPlaceholderName(authorName, author) ? authorName : null } }),
      fromMe: result.fromMe,
      kind: result.kind,
      body: mediaId || !result.media ? result.body : result.bodyWithoutMedia,
      quotedId: result.quotedId,
      mediaId,
      sentAt: result.sentAt,
      clientId: result.clientId,
      ...(result.ack !== undefined && { ack: result.ack }),
    });
    // Discord shows no read receipts: a reply from the contact means they read what came before.
    if (this.network.acksFromActivity && !result.fromMe && result.kind !== "reaction") await this.host.updateAckThrough?.(key, 4, result.id);
  }

  private async alreadyStored(chatId: string, messageId: string): Promise<boolean> {
    const [row] = await this.host.db
      .select({ id: messages.id })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .innerJoin(identities, eq(identities.id, conversations.identityId))
      .where(and(eq(identities.connectionId, this.id), eq(identities.externalId, chatId), eq(messages.id, messageId)));
    return !!row;
  }

  /** Receipts from a participant move our messages to read; on Discord, a participant typing moves them to delivered. */
  private async handleEphemeral(key: string, room: RoomDescriptor, events: EphemeralEvent[]): Promise<void> {
    const isParticipant = (mxid: string) => room.participants.some((p) => p.mxid === mxid);
    try {
      for (const event of events) {
        if (event.type === "m.receipt" && this.network.capabilities.readReceipts) {
          for (const [eventId, types] of Object.entries(event.content ?? {})) {
            const readers = (types as Record<string, Record<string, unknown>> | undefined)?.["m.read"] ?? {};
            if (Object.keys(readers).some(isParticipant)) await this.host.updateAckThrough?.(key, 4, eventId);
          }
        }
        if (event.type === "m.typing" && this.network.acksFromActivity) {
          const typing = (event.content?.user_ids as string[] | undefined) ?? [];
          if (typing.some(isParticipant)) await this.host.updateAckThrough?.(key, 3);
        }
      }
    } catch (error) {
      this.log.warn({ err: { message: (error as Error).message } }, "matrix receipt or typing not applied");
    }
  }

  /**
   * Name, avatar and network handle of the chat, refreshed with the ghost's profile (every profileTtlMs) or when the
   * room changed. Best effort: a failure here never blocks a message.
   */
  private async refreshIdentity(key: string, room: RoomDescriptor): Promise<void> {
    try {
      const ghost = room.isGroup ? null : room.participants[0]!;
      const profile = ghost ? await profileOf(this, ghost.mxid) : null;
      const avatarMxc = ghost ? profile!.avatarMxc : room.avatarMxc;
      const party = this.chatParty(key, room);
      const signature = `${party.displayName}|${avatarMxc}`;
      const checked = this.identityChecked.get(key);
      if (checked && checked.signature === signature && !profile?.fresh) return;
      this.identityChecked.set(key, { at: Date.now(), signature });
      const { metadata } = await this.host.upsertIdentity(party);
      if (isMxc(avatarMxc) && metadata?.avatarMxc !== avatarMxc) {
        const stored = await downloadInto(this.session(), this.host, avatarMxc, { chatId: key, name: "avatar" });
        await this.host.upsertIdentity({ externalId: key, avatarMediaId: stored.mediaId, metadata: { avatarMxc } });
      }
      if (ghost && this.network.searchUsers && !metadata?.handle && party.displayName) await this.lookUpHandle(ghost.mxid, party.displayName);
    } catch (error) {
      this.log.warn({ err: { message: (error as Error).message } }, "matrix chat details not refreshed");
    }
  }

  /**
   * The user name (and Telegram phone) of a contact comes only from the bridge's search, by display name; only the
   * result that is this very ghost counts. Telegram's search misses full names, so shorter prefixes are tried.
   */
  private async lookUpHandle(mxid: string, displayName: string): Promise<void> {
    const telegram = this.network.channel === "telegram";
    const tried = this.handleTried.get(mxid);
    if (tried !== undefined && (!telegram || Date.now() - tried < MATRIX_LIMITS.identifierRetryMs)) return;
    this.handleTried.set(mxid, Date.now());
    const words = displayName.trim().split(/\s+/).filter(Boolean);
    const queries = telegram ? [...new Set([words.join(" "), words.slice(0, 2).join(" "), words[0] ?? ""])].filter(Boolean) : [words.join(" ")];
    for (const query of queries) {
      const { results } = await searchUsers(this.provisioning(), query);
      const found = results?.find((r) => r.mxid === mxid);
      if (!found) continue;
      const handle = handleOfIdentifiers(found.identifiers);
      const phone = phoneOfIdentifiers(found.identifiers);
      await this.host.upsertIdentity({ externalId: mxid, ...(phone && { phone }), ...(handle && { metadata: { handle } }) });
      return;
    }
  }
}

export type SearchResult = { id?: string; name?: string; mxid?: string; identifiers?: string[] };

export function searchUsers(provisioning: Provisioning, query: string): Promise<{ results?: SearchResult[] }> {
  return provision(provisioning, { method: "POST", path: "/search_users", body: { query } });
}
