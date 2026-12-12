import { eq } from "drizzle-orm";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { beforeEach, describe, expect, it } from "vitest";
import { registerDriver } from "../../channels/registry.js";
import type { ChannelDriver, ChannelHost } from "../../channels/types.js";
import { connections, conversations } from "../../db/schema.js";
import { inboundText } from "../../test/conversations.js";
import { type Inject, useTestApp } from "../../test/helpers.js";

const SECRET = "pairing-credentials-that-must-stay-on-the-server";
const hosts = new Map<string, ChannelHost>();
const stops: Array<{ id: string; logout: boolean }> = [];
let failStart = false;
const pairing: ChannelDriver = {
  channel: "pairing",
  capabilities: { media: true, reactions: false, edit: false, delete: false, typing: false, readReceipts: false, pairing: ["qr", "code"] },
  async start(connection, host) {
    if (failStart) throw new Error("cannot reach the network");
    hosts.set(connection.id, host);
    await host.saveSecret(SECRET);
    await host.setStatus("pairing", null, { qr: "qr-text-1" });
  },
  async stop(id, { logout }) {
    stops.push({ id, logout });
  },
  async requestPairingCode() {
    return "ABCD-1234";
  },
  async sendText() {
    return { id: "x" };
  },
};
registerDriver(pairing);

const ctx = useTestApp();
let owner: { inject: Inject };

beforeEach(async () => {
  owner = await ctx.signUpOwner();
  stops.length = 0;
  failStart = false;
});

async function create(channel = "pairing") {
  const res = await owner.inject({ method: "POST", url: "/api/v1/connections", payload: { channel, name: "Phone" } });
  expect(res.statusCode).toBe(201);
  return res.json().id as string;
}

describe("connections", () => {
  it("lists the offered channels with their capabilities", async () => {
    const res = await owner.inject({ url: "/api/v1/connections" });
    expect(res.json().items).toEqual([]);
    const channels = res.json().channels.map((c: { channel: string }) => c.channel);
    expect(channels).toEqual(expect.arrayContaining(["demo", "pairing"]));
    const unknown = await owner.inject({ method: "POST", url: "/api/v1/connections", payload: { channel: "nope", name: "x" } });
    expect(unknown.json().error.code).toBe("CHANNEL_UNAVAILABLE");
  });

  it("creates stopped, starts, keeps the QR in memory only and never returns the secret", async () => {
    const id = await create();
    const started = await owner.inject({ method: "POST", url: `/api/v1/connections/${id}/start` });
    expect(started.json()).toMatchObject({ status: "pairing", enabled: true, hasSecret: true, qr: "qr-text-1" });
    const [row] = await ctx.db.select().from(connections).where(eq(connections.id, id));
    expect(row!.secret!.startsWith("v1:")).toBe(true);
    expect(await hosts.get(id)!.loadSecret()).toBe(SECRET);
    await hosts.get(id)!.setStatus("connected", null, { selfExternalId: "5511990000001@test" });
    const bodies = [
      (await owner.inject({ url: "/api/v1/connections" })).body,
      (await owner.inject({ url: `/api/v1/connections/${id}` })).body,
      (await owner.inject({ method: "PATCH", url: `/api/v1/connections/${id}`, payload: { name: "Renamed" } })).body,
    ];
    for (const body of bodies) {
      expect(body).not.toContain(SECRET);
      expect(body).not.toContain(row!.secret!);
      expect(body).not.toContain('"secret"');
    }
    expect(JSON.parse(bodies[1]!)).toMatchObject({ status: "connected", qr: null, selfExternalId: "5511990000001@test" });
    const code = await owner.inject({ method: "POST", url: `/api/v1/connections/${id}/pairing-code`, payload: { phone: "+55 11 99000-0001" } });
    expect(code.json()).toEqual({ code: "ABCD-1234" });
  });

  it("stops without logging out, logs out forgetting the pairing", async () => {
    const id = await create();
    await owner.inject({ method: "POST", url: `/api/v1/connections/${id}/start` });
    const stopped = await owner.inject({ method: "POST", url: `/api/v1/connections/${id}/stop` });
    expect(stopped.json()).toMatchObject({ status: "disconnected", enabled: false, hasSecret: true });
    const out = await owner.inject({ method: "POST", url: `/api/v1/connections/${id}/logout` });
    expect(out.json()).toMatchObject({ status: "disconnected", hasSecret: false });
    expect(stops).toEqual([
      { id, logout: false },
      { id, logout: true },
    ]);
  });

  it("answers 502 when the driver cannot start, and starts enabled connections at boot with a retry", async () => {
    const id = await create();
    failStart = true;
    const res = await owner.inject({ method: "POST", url: `/api/v1/connections/${id}/start` });
    expect(res.statusCode).toBe(502);
    expect(res.json().error.code).toBe("CHANNEL_REFUSED");
    expect((await owner.inject({ url: `/api/v1/connections/${id}` })).json()).toMatchObject({ status: "error", enabled: true });
    failStart = false;
    await ctx.app.channels.startAll();
    expect((await owner.inject({ url: `/api/v1/connections/${id}` })).json().status).toBe("pairing");
  });

  it("deletes the connection with its conversations and files", async () => {
    const id = await create();
    await owner.inject({ method: "POST", url: `/api/v1/connections/${id}/start` });
    const host = hosts.get(id)!;
    const { mediaId } = await host.storeMedia(Readable.from([Buffer.from("bytes")]), { chatId: "5511990000001@test", mime: "image/png", name: "a.png" });
    const { conversationId } = await host.receiveMessage(inboundText({ kind: "image", mediaId }));
    expect(existsSync(join(ctx.dataDir, "media", conversationId))).toBe(true);
    expect((await owner.inject({ method: "DELETE", url: `/api/v1/connections/${id}` })).statusCode).toBe(204);
    expect(await ctx.db.$count(conversations)).toBe(0);
    expect(existsSync(join(ctx.dataDir, "media", conversationId))).toBe(false);
    expect(stops).toContainEqual({ id, logout: true });
  });
});
