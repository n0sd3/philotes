// A fake socket that the tests drive by emitting library events, and a session wired to the real server host
// (real PostgreSQL through the server's test helpers). Every phone and name here is synthetic.
import type { ChannelHost } from "@philotes/server/channels";
import type { UserFacingSocketConfig, WASocket } from "libzapitu-rf";
import { Readable } from "node:stream";
import { vi } from "vitest";
import { insertConnection } from "../../../../server/src/test/conversations.js";
import type { TestContext } from "../../../../server/src/test/helpers.js";
import type { MediaTools } from "../media.js";
import { type SessionDeps, WaSession } from "../session.js";

export const PHONE = "5511990000001@s.whatsapp.net";
export const PHONE_SHORT = "551190000001@s.whatsapp.net";
export const LID = "100000000000001@lid";
export const SELF = "5511990000009@s.whatsapp.net";

type Listener = (data: unknown) => unknown;

export class FakeSocket {
  readonly listeners = new Map<string, Set<Listener>>();
  user: { id: string; lid?: string } | undefined;
  private sent = 0;
  readonly ev = {
    on: (event: string, listener: Listener) => {
      if (!this.listeners.has(event)) this.listeners.set(event, new Set());
      this.listeners.get(event)!.add(listener);
    },
    off: (event: string, listener: Listener) => this.listeners.get(event)?.delete(listener),
  };
  end = vi.fn();
  logout = vi.fn(async () => undefined);
  requestPairingCode = vi.fn(async () => "ABCD1234");
  sendMessage = vi.fn(async (jid: string, content: Record<string, unknown>, _options?: unknown) => ({
    key: { id: `SENT${++this.sent}`, remoteJid: jid, fromMe: true },
    message: typeof content.text === "string" && !content.edit ? { conversation: content.text } : { extendedTextMessage: { text: "x" } },
  }));
  onWhatsApp = vi.fn(async (..._jids: string[]): Promise<Array<{ jid: string; exists: boolean; lid?: string }>> => []);
  sendPresenceUpdate = vi.fn(async () => undefined);
  readMessages = vi.fn(async () => undefined);
  groupMetadata = vi.fn(async (jid: string) => ({ id: jid, subject: "Grupo Exemplo", participants: [] }));
  profilePictureUrl = vi.fn(async (): Promise<string | undefined> => {
    throw new Error("item-not-found");
  });
  query = vi.fn(async (_node: unknown) => ({}));
  updateBlockStatus = vi.fn(async () => undefined);

  constructor(readonly config: UserFacingSocketConfig) {}

  emit(event: string, data: unknown): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) listener(data);
  }

  open(user = { id: `${SELF.split("@")[0]}:3@s.whatsapp.net` }): void {
    this.user = user;
    this.emit("connection.update", { connection: "open" });
  }

  close(statusCode: number): void {
    this.emit("connection.update", { connection: "close", lastDisconnect: { error: Object.assign(new Error("closed"), { output: { statusCode } }), date: new Date() } });
  }
}

export interface Harness {
  session: WaSession;
  host: ChannelHost;
  sockets: FakeSocket[];
  connectionId: string;
  tools: MediaTools;
  /** Lets the session's async handlers run. */
  settle(): Promise<void>;
  status(): Promise<{ status: string; status_detail: string | null; secret: string | null; self_external_id: string | null }>;
}

const running: WaSession[] = [];

export async function stopHarnesses(): Promise<void> {
  for (const session of running.splice(0)) await session.stop(false);
}

export async function startHarness(ctx: TestContext, options: { start?: boolean; deps?: Partial<SessionDeps> } = {}): Promise<Harness> {
  const connectionId = await insertConnection(ctx.db, "whatsapp");
  // The runtime's own host: the same object a driver receives in production.
  const host = (ctx.app.channels as unknown as { host(id: string): ChannelHost }).host(connectionId);
  const sockets: FakeSocket[] = [];
  // Without ffmpeg by default: conversions answer null.
  const tools: MediaTools = {
    probeVideo: vi.fn(async () => ({ width: 720, height: 1280, durationMs: 4000 })),
    toVoiceNote: vi.fn(async () => null),
    gifToVideo: vi.fn(async (): Promise<string | null> => null),
    toJpeg: vi.fn(async (): Promise<string | null> => null),
  };
  const session = new WaSession({ id: connectionId } as never, host, {
    makeSocket: (config) => {
      const socket = new FakeSocket(config);
      sockets.push(socket);
      return socket as unknown as WASocket;
    },
    version: async () => [2, 3000, 1],
    download: async () => Readable.from([Buffer.from("fake media bytes")]),
    tools,
    fetchPicture: async () => Readable.from([Buffer.from("fake picture")]),
    random: () => 0,
    ...options.deps,
  });
  running.push(session);
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await new Promise((resolve) => setImmediate(resolve));
      await session.idle();
    }
  };
  const status = async () => {
    const { rows } = await ctx.pool.query("select status, status_detail, secret, self_external_id from connections where id = $1", [connectionId]);
    return rows[0];
  };
  if (options.start !== false) await session.start();
  return { session, host, sockets, connectionId, tools, settle, status };
}
