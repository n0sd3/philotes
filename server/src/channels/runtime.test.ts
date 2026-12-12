import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../db/client.js";
import { connections } from "../db/schema.js";
import { useTestApp } from "../test/helpers.js";
import { registerDriver } from "./registry.js";
import { CHANNEL_LIMITS, ChannelRuntime } from "./runtime.js";
import type { ChannelDriver, ChannelHost } from "./types.js";

// One driver whose start and stop each test shapes.
const hosts = new Map<string, ChannelHost>();
const stops: string[] = [];
let onStart: (id: string, host: ChannelHost) => Promise<void> = async () => {};
let onStop: (id: string) => Promise<void> = async () => {};
const driver: ChannelDriver = {
  channel: "lifecycle",
  capabilities: { media: false, reactions: false, edit: false, delete: false, typing: false, readReceipts: false, pairing: [] },
  async start(connection, host) {
    hosts.set(connection.id, host);
    await onStart(connection.id, host);
    await host.setStatus("connected");
  },
  async stop(id) {
    stops.push(id);
    await onStop(id);
  },
  async sendText() {
    return { id: "x" };
  },
};
registerDriver(driver);

const ctx = useTestApp();

beforeEach(() => {
  hosts.clear();
  stops.length = 0;
  onStart = async () => {};
  onStop = async () => {};
});

async function enabledConnection(): Promise<string> {
  const [row] = await ctx.db.insert(connections).values({ channel: "lifecycle", name: "Test", enabled: true }).returning({ id: connections.id });
  return row!.id;
}

const statusOf = async (id: string) => (await ctx.db.select().from(connections).where(eq(connections.id, id)))[0]!;

/** A gate a test opens when it wants a pending start or stop to go on. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

describe("channel runtime", () => {
  it("starts every enabled connection at boot even when one hangs", async () => {
    const hanging = await enabledConnection();
    const quick = await enabledConnection();
    const hold = gate();
    onStart = (id) => (id === hanging ? hold.opened : Promise.resolve());
    const boot = ctx.app.channels.startAll();
    await vi.waitFor(async () => expect((await statusOf(quick)).status).toBe("connected"));
    hold.open();
    await boot;
    expect((await statusOf(hanging)).status).toBe("connected");
  });

  it("survives a database that fails while starting a connection", async () => {
    const id = await enabledConnection();
    const down = new Error("database down");
    // Every query on it rejects when awaited (catch included), like a pool with no server behind it.
    const failing = (): unknown =>
      new Proxy(() => {}, {
        get: (_target, prop) =>
          prop === "then"
            ? (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) => Promise.reject(down).then(ok, fail)
            : prop === "catch"
              ? (fail: (e: unknown) => unknown) => Promise.reject(down).catch(fail)
              : failing(),
        apply: () => failing(),
      });
    let first = true;
    const db = {
      select: (...args: Parameters<Db["select"]>) => (first ? ((first = false), ctx.db.select(...args)) : failing()),
      update: () => failing(),
    } as unknown as Db;
    const runtime = new ChannelRuntime({ db, log: ctx.app.log, secrets: undefined as never, media: ctx.app.media, enableDemo: false });
    await expect(runtime.startAll()).resolves.toBeUndefined();
    expect(hosts.has(id)).toBe(false);
    await runtime.stopAll();
  });

  it("stops drivers in parallel within a time limit, the host working until they end", async () => {
    const saving = await enabledConnection();
    const stuck = await enabledConnection();
    await ctx.app.channels.startAll();
    const limit = CHANNEL_LIMITS.stopMs;
    CHANNEL_LIMITS.stopMs = 100;
    onStop = async (id) => {
      if (id === stuck) return new Promise(() => {});
      // A connector drains its queue and saves its credentials while stopping.
      await new Promise((resolve) => setTimeout(resolve, 20));
      await hosts.get(id)!.saveSecret("latest-credentials");
    };
    try {
      await ctx.app.channels.stopAll();
    } finally {
      CHANNEL_LIMITS.stopMs = limit;
    }
    expect(new Set(stops)).toEqual(new Set([saving, stuck]));
    expect((await statusOf(saving)).secret).not.toBeNull();
    await expect(hosts.get(saving)!.saveSecret("after")).rejects.toThrow("shutting down");
  });

  it("undoes a start that resolves after the connection was stopped", async () => {
    const id = await enabledConnection();
    const hold = gate();
    onStart = () => hold.opened;
    const starting = ctx.app.channels.start(id);
    await vi.waitFor(() => expect(hosts.has(id)).toBe(true));
    await ctx.app.channels.stop(id, "lifecycle", false);
    expect(stops).toEqual([id]);
    hold.open();
    await starting;
    // The late start was stopped again and is not registered as running.
    expect(stops).toEqual([id, id]);
    await ctx.app.channels.stopAll();
    expect(stops).toEqual([id, id]);
  });

  it("clears enabled when the driver reports a status with disable", async () => {
    const id = await enabledConnection();
    await ctx.app.channels.start(id);
    await hosts.get(id)!.setStatus("disconnected", "logged_out", { disable: true });
    expect(await statusOf(id)).toMatchObject({ status: "disconnected", statusDetail: "logged_out", enabled: false });
  });
});
