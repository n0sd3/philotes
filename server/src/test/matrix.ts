// Helpers for the Matrix channel tests. Every id, name and secret here is synthetic.
//
// - `matrixEnv()`: the throwaway homeserver of `tools/check.sh test-matrix` (fails when it is missing).
// - `registerMatrixUser(localpart)`: an account made with the shared-secret API; fake ghosts are plain users such as
//   `@instagram_100:philotes.test` acting as the bridge.
// - `stubBridge()`: a provisioning API stub (HTTP and the Discord QR WebSocket) that records every request.
// - `recordingHost(db, connectionId, dataDir)`: a ChannelHost that stores through the real inbound path and records calls.
import { createHmac, randomBytes } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import Fastify from "fastify";
import { WebSocketServer, type WebSocket } from "ws";
import { createMatrixDrivers } from "../channels/matrix/index.js";
import { userIdOf } from "../channels/matrix/http.js";
import { MATRIX_LIMITS, NETWORKS } from "../channels/matrix/networks.js";
import type { ChannelDriver, ChannelHost, InboundMessage, InboundParty } from "../channels/types.js";
import { MATRIX_CHANNELS, type MatrixChannel, type MatrixConfig } from "../config.js";
import type { Db } from "../db/client.js";
import { connections } from "../db/schema.js";
import { storeMedia } from "../lib/media.js";
import * as inbound from "../modules/conversations/inbound.js";
import { eq } from "drizzle-orm";

/** A logger that drops everything (unit tests). */
export const silentLogger = Fastify({ logger: false }).log;

export const PROVISIONING_SECRET = "philotes-test-provisioning-secret";

export function matrixEnv() {
  const url = process.env.TEST_MATRIX_URL;
  const serverName = process.env.TEST_MATRIX_SERVER_NAME;
  const secret = process.env.TEST_MATRIX_REGISTRATION_SECRET;
  if (!url || !serverName || !secret) throw new Error("TEST_MATRIX_URL is not set: run these tests with tools/check.sh test-matrix");
  return { url, serverName, secret };
}

export function matrixConfig(provisioningUrl: string, overrides: Partial<MatrixConfig> = {}): MatrixConfig {
  const env = matrixEnv();
  return {
    homeserverUrl: env.url,
    serverName: env.serverName,
    registrationSecret: env.secret,
    provisioningSecret: PROVISIONING_SECRET,
    channels: [...MATRIX_CHANNELS],
    provisioningUrls: { instagram: provisioningUrl, messenger: provisioningUrl, discord: provisioningUrl, telegram: provisioningUrl },
    ...overrides,
  };
}

export const randomDigits = (n = 12) => String(BigInt(`0x${randomBytes(8).toString("hex")}`)).slice(0, n).padStart(n, "1");

/** Polls `check` until it returns something truthy. */
export async function waitFor<T>(check: () => T | Promise<T>, timeoutMs = 20_000, what = "condition"): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

// ---- Accounts on the test homeserver ----

async function call<T>(base: string, method: string, path: string, token?: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body !== undefined && !(body instanceof Uint8Array) && { "content-type": "application/json" }), ...headers },
    body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw Object.assign(new Error(`${method} ${path.split("?")[0]} ${res.status} ${text}`), { status: res.status, body: text });
  return (text ? JSON.parse(text) : {}) as T;
}

let syncCalls = 0;

/** A Matrix user on the test homeserver, acting as a fake ghost (the bridge) or as anyone else. */
export class MatrixTestUser {
  constructor(
    readonly userId: string,
    readonly token: string,
    private readonly base: string,
  ) {}

  api<T = Record<string, unknown>>(method: string, path: string, body?: unknown, headers?: Record<string, string>) {
    return call<T>(this.base, method, path, this.token, body, headers);
  }

  async createRoom(invite: string[], extra: Record<string, unknown> = {}): Promise<string> {
    const { room_id } = await this.api<{ room_id: string }>("POST", "/_matrix/client/v3/createRoom", { invite, preset: "private_chat", ...extra });
    return room_id;
  }

  join(roomId: string) {
    return this.api("POST", `/_matrix/client/v3/join/${encodeURIComponent(roomId)}`, {});
  }

  invite(roomId: string, userId: string) {
    return this.api("POST", `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/invite`, { user_id: userId });
  }

  leave(roomId: string) {
    return this.api("POST", `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/leave`, {});
  }

  async send(roomId: string, content: Record<string, unknown>, type = "m.room.message"): Promise<string> {
    const txn = randomBytes(8).toString("hex");
    const { event_id } = await this.api<{ event_id: string }>("PUT", `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/${type}/${txn}`, content);
    return event_id;
  }

  text(roomId: string, body: string, extra: Record<string, unknown> = {}) {
    return this.send(roomId, { msgtype: "m.text", body, ...extra });
  }

  async redact(roomId: string, eventId: string): Promise<string> {
    const { event_id } = await this.api<{ event_id: string }>(
      "PUT",
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/redact/${encodeURIComponent(eventId)}/${randomBytes(6).toString("hex")}`,
      {},
    );
    return event_id;
  }

  setDisplayName(name: string) {
    return this.api("PUT", `/_matrix/client/v3/profile/${encodeURIComponent(this.userId)}/displayname`, { displayname: name });
  }

  typing(roomId: string, typing: boolean) {
    return this.api("PUT", `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/typing/${encodeURIComponent(this.userId)}`, typing ? { typing, timeout: 10_000 } : { typing });
  }

  /** Synapse caches a sync answer for two minutes by its parameters: a distinct timeout makes each call fresh. */
  sync(since?: string) {
    const timeout = (syncCalls = (syncCalls + 1) % 500) + 1;
    return this.api<SyncBody>("GET", `/_matrix/client/v3/sync?timeout=${timeout}${since ? `&since=${encodeURIComponent(since)}` : ""}`);
  }

  async upload(bytes: Uint8Array, mime: string, name: string): Promise<string> {
    const { content_uri } = await this.api<{ content_uri: string }>("POST", `/_matrix/media/v3/upload?filename=${encodeURIComponent(name)}`, bytes, { "content-type": mime });
    return content_uri;
  }

  async download(mxc: string): Promise<Buffer> {
    const [server, media] = mxc.slice("mxc://".length).split("/");
    const res = await fetch(`${this.base}/_matrix/client/v1/media/download/${server}/${media}`, { headers: { authorization: `Bearer ${this.token}` } });
    if (!res.ok) throw new Error(`download ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }

  async messages(roomId: string, limit = 50): Promise<Array<Record<string, unknown> & { type: string; sender: string; event_id: string; content: Record<string, unknown> }>> {
    const { chunk } = await this.api<{ chunk: never[] }>("GET", `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=${limit}`);
    return chunk;
  }

  async invites(): Promise<string[]> {
    return Object.keys((await this.sync()).rooms?.invite ?? {});
  }
}

export type SyncBody = {
  next_batch: string;
  rooms?: {
    join?: Record<string, { timeline?: { events?: Array<{ type: string; sender: string; event_id: string; content: Record<string, unknown> }> }; ephemeral?: { events?: Array<{ type: string; content: Record<string, unknown> }> } }>;
    invite?: Record<string, unknown>;
  };
};

const TEST_PASSWORD = "philotes-test-password";

/** Registers `localpart` (or logs in when it exists) with the shared-secret API. */
export async function registerMatrixUser(localpart: string): Promise<MatrixTestUser> {
  const { url, secret } = matrixEnv();
  const { nonce } = await call<{ nonce: string }>(url, "GET", "/_synapse/admin/v1/register");
  const mac = createHmac("sha1", secret).update(`${nonce}\0${localpart}\0${TEST_PASSWORD}\0notadmin`).digest("hex");
  try {
    const res = await call<{ user_id: string; access_token: string }>(url, "POST", "/_synapse/admin/v1/register", undefined, {
      nonce,
      username: localpart,
      password: TEST_PASSWORD,
      admin: false,
      mac,
    });
    return new MatrixTestUser(res.user_id, res.access_token, url);
  } catch (error) {
    if (!String((error as { body?: string }).body).includes("M_USER_IN_USE")) throw error;
    const res = await call<{ user_id: string; access_token: string }>(url, "POST", "/_matrix/client/v3/login", undefined, {
      type: "m.login.password",
      identifier: { type: "m.id.user", user: localpart },
      password: TEST_PASSWORD,
    });
    return new MatrixTestUser(res.user_id, res.access_token, url);
  }
}

// ---- Stub provisioning API ----

export type RecordedRequest = { method: string; path: string; query: URLSearchParams; headers: IncomingHttpHeaders; body: unknown };
type Handler = (req: RecordedRequest) => { status?: number; body?: unknown } | Promise<{ status?: number; body?: unknown }>;

export type StubBridge = {
  url: string;
  requests: RecordedRequest[];
  /** `"GET /_matrix/provision/v3/whoami"` → answer (a key ending in `*` matches by prefix); unknown routes answer 404. */
  on(route: string, handler: Handler): void;
  /** Called for each Discord QR WebSocket; the request carries the upgrade headers. */
  onQrSocket(handler: (socket: WebSocket, req: IncomingMessage) => void): void;
  close(): Promise<void>;
};

export async function stubBridge(): Promise<StubBridge> {
  const handlers = new Map<string, Handler>();
  const requests: RecordedRequest[] = [];
  let qrHandler: ((socket: WebSocket, req: IncomingMessage) => void) | null = null;
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      const url = new URL(req.url ?? "/", "http://stub");
      const raw = Buffer.concat(chunks).toString();
      let body: unknown = raw;
      try {
        body = raw ? JSON.parse(raw) : undefined;
      } catch {
        // kept as text
      }
      const recorded = { method: req.method ?? "GET", path: url.pathname, query: url.searchParams, headers: req.headers, body };
      requests.push(recorded);
      const route = `${recorded.method} ${url.pathname}`;
      const handler = handlers.get(route) ?? [...handlers].find(([key]) => key.endsWith("*") && route.startsWith(key.slice(0, -1)))?.[1];
      const answer = handler ? await handler(recorded) : { status: 404, body: { errcode: "M_NOT_FOUND" } };
      res.writeHead(answer.status ?? 200, { "content-type": "application/json" });
      res.end(JSON.stringify(answer.body ?? {}));
    });
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    requests.push({ method: "UPGRADE", path: new URL(req.url ?? "/", "http://stub").pathname, query: new URL(req.url ?? "/", "http://stub").searchParams, headers: req.headers, body: undefined });
    if (req.headers.authorization !== `Bearer ${PROVISIONING_SECRET}`) {
      socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => qrHandler?.(ws, req));
  });
  await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    on: (route, handler) => void handlers.set(route, handler),
    onQrSocket: (handler) => void (qrHandler = handler),
    close: () =>
      new Promise<void>((resolve) => {
        for (const client of wss.clients) client.terminate();
        wss.close();
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

// ---- Recording host ----

export type RecordingHost = ChannelHost & {
  received: InboundMessage[];
  edits: Array<{ id: string; body: string }>;
  deletes: string[];
  acksThrough: Array<{ chatId: string; ack: number; throughId?: string | null }>;
  statuses: Array<{ status: string; detail?: string | null; selfExternalId?: string | null }>;
  identities: InboundParty[];
  logins: number;
  logs: Array<{ level: string; msg: string; data: unknown }>;
  /** Makes receiveMessage throw for matching messages (a non-infrastructure failure). */
  failWhen: ((message: InboundMessage) => boolean) | null;
};

/** A host that stores through the real inbound path (so idempotency and edits behave as in the app) and records calls. */
export function recordingHost(db: Db, connectionId: string, dataDir: string): RecordingHost {
  const logs: RecordingHost["logs"] = [];
  const logger = Fastify({ logger: { level: "debug", stream: { write: (line: string) => void collect(logs, line) } } }).log;
  const byId = eq(connections.id, connectionId);
  const host: RecordingHost = {
    connectionId,
    db,
    logger,
    received: [],
    edits: [],
    deletes: [],
    acksThrough: [],
    statuses: [],
    identities: [],
    logins: 0,
    logs,
    failWhen: null,
    async receiveMessage(message) {
      if (host.failWhen?.(message)) throw new Error("test failure while storing");
      host.received.push(message);
      return inbound.receiveMessage(db, connectionId, message);
    },
    async updateAck(ref, ack) {
      await inbound.updateAck(db, connectionId, ref, ack);
    },
    async applyEdit(ref, body, editedAt) {
      host.edits.push({ id: ref.id, body });
      await inbound.applyEdit(db, connectionId, ref, body, editedAt);
    },
    async applyDelete(ref) {
      host.deletes.push(ref.id);
      await inbound.applyDelete(db, connectionId, ref);
    },
    async upsertIdentity(party) {
      host.identities.push(party);
      const identity = await inbound.resolveIdentity(db, connectionId, party);
      return { identityId: identity.id, personId: identity.personId, metadata: identity.metadata };
    },
    async updateAckThrough(chatId, ack, throughId) {
      host.acksThrough.push({ chatId, ack, throughId });
      await inbound.updateAckThrough(db, connectionId, chatId, ack, throughId);
    },
    async setStatus(status, detail, opts) {
      host.statuses.push({ status, detail, selfExternalId: opts?.selfExternalId });
      await db
        .update(connections)
        .set({ status, statusDetail: detail ?? null, ...(opts?.selfExternalId !== undefined && { selfExternalId: opts.selfExternalId }), ...(opts?.disable && { enabled: false }) })
        .where(byId);
    },
    async saveSecret(value) {
      await db.update(connections).set({ secret: value }).where(byId);
    },
    async loadSecret() {
      const [row] = await db.select({ secret: connections.secret }).from(connections).where(byId);
      return row?.secret ?? null;
    },
    async saveCursor(cursor) {
      await db.update(connections).set({ syncCursor: cursor }).where(byId);
    },
    loginChanged() {
      host.logins++;
    },
    async storeMedia(stream, meta) {
      const identity = await inbound.resolveIdentity(db, connectionId, { externalId: meta.chatId });
      return storeMedia(db, { dataDir, maxBytes: 1024 * 1024 }, await inbound.resolveConversation(db, identity), stream, meta);
    },
  };
  return host;
}

function collect(logs: RecordingHost["logs"], line: string) {
  const entry = JSON.parse(line) as { level: number; msg: string };
  logs.push({ level: entry.level >= 50 ? "error" : entry.level >= 40 ? "warn" : entry.level >= 30 ? "info" : "debug", msg: entry.msg, data: entry });
}

/** The connection row as a driver's start() receives it. */
export async function connectionRow(db: Db, connectionId: string) {
  const [row] = await db.select().from(connections).where(eq(connections.id, connectionId));
  const { secret, ...rest } = row!;
  void secret;
  return rest;
}

// ---- A connection of the real driver against the test homeserver ----

export const TEST_SECRET_KEY = "philotes-matrix-test-secret-key-0123456789";

/** Short timings so the loop reacts within a test; the values the contract fixes are checked by the unit tests. */
export function useFastLimits() {
  Object.assign(MATRIX_LIMITS, {
    syncTimeoutMs: 1_000,
    syncMarginMs: 10_000,
    retryMs: 200,
    backoffMaxMs: 1_000,
    quarantineAttempts: 3,
    quarantineWindowMs: 1_500,
    joinTimeoutMs: 4_000,
    joinPollMs: 100,
  });
}

const GHOST_LOCALPART: Record<MatrixChannel, string> = { instagram: "instagram_", messenger: "facebook_", discord: "discord_", telegram: "telegram_" };

/** A fake ghost of the network: a plain user whose localpart has the bridge's prefix. */
export async function registerGhost(channel: MatrixChannel, name = "Ana Exemplo", suffix = channel === "discord" ? randomDigits(18) : randomDigits()) {
  const ghost = await registerMatrixUser(`${GHOST_LOCALPART[channel]}${suffix}`);
  await ghost.setDisplayName(name);
  if (!ghost.userId.startsWith(NETWORKS[channel].ghostPrefix)) throw new Error("ghost prefix mismatch");
  return Object.assign(ghost, { suffix });
}

/** A stub bridge answering whoami/ping as logged in with `selfSuffix` (the own-account ghost). */
export function bridgeLoggedIn(bridge: StubBridge, selfSuffix: string) {
  bridge.on("GET /_matrix/provision/v3/whoami", () => ({ body: { login_flows: [{ id: "cookies", name: "Cookies" }], logins: [{ id: selfSuffix, name: "Owner" }] } }));
  bridge.on("GET /_matrix/provision/v1/ping", () => ({ body: { discord: { logged_in: true, id: selfSuffix, username: "owner" } } }));
}

export type TestConnection = {
  connectionId: string;
  userId: string;
  driver: ChannelDriver;
  host: RecordingHost;
  start(): Promise<void>;
  stop(): Promise<void>;
};

/** A connection row plus a fresh driver per start (a restart is a new process for the driver). */
export async function matrixConnection(db: Db, dataDir: string, channel: MatrixChannel, matrix: MatrixConfig, insert: (db: Db, channel: string) => Promise<string>): Promise<TestConnection> {
  const connectionId = await insert(db, channel);
  const host = recordingHost(db, connectionId, dataDir);
  const conn: TestConnection = {
    connectionId,
    userId: userIdOf(connectionId, matrix.serverName),
    driver: createMatrixDrivers({ matrix, secretKey: TEST_SECRET_KEY }).find((d) => d.channel === channel)!,
    host,
    async start() {
      conn.driver = createMatrixDrivers({ matrix, secretKey: TEST_SECRET_KEY }).find((d) => d.channel === channel)!;
      await conn.driver.start(await connectionRow(db, connectionId), host);
    },
    async stop() {
      await conn.driver.stop(connectionId, { logout: false });
    },
  };
  return conn;
}
