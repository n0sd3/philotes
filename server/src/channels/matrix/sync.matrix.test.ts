// The Matrix driver against a real homeserver (tools/check.sh test-matrix). Fake ghosts are plain users acting as the
// bridge; the bridge's provisioning API is a stub. Without TEST_MATRIX_URL this file fails on purpose.
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { connections, identities, matrixDeadLetters, messageEdits, messages } from "../../db/schema.js";
import * as inbound from "../../modules/conversations/inbound.js";
import { insertConnection } from "../../test/conversations.js";
import { useTestApp } from "../../test/helpers.js";
import { MATRIX_LIMITS } from "./networks.js";
import {
  bridgeLoggedIn,
  matrixConfig,
  matrixConnection,
  matrixEnv,
  randomDigits,
  registerGhost,
  registerMatrixUser,
  type StubBridge,
  stubBridge,
  type TestConnection,
  useFastLimits,
  waitFor,
} from "../../test/matrix.js";

matrixEnv();
const ctx = useTestApp();
let bridge: StubBridge;
let selfSuffix: string;
const running: TestConnection[] = [];

beforeEach(useFastLimits);
beforeEach(async () => {
  bridge = await stubBridge();
  selfSuffix = randomDigits();
  bridgeLoggedIn(bridge, selfSuffix);
});
afterEach(async () => {
  for (const conn of running.splice(0)) await conn.stop().catch(() => undefined);
  await bridge.close();
});

async function connect(channel: "instagram" | "messenger" | "telegram" | "discord" = "telegram") {
  const conn = await matrixConnection(ctx.db, ctx.dataDir, channel, matrixConfig(bridge.url), insertConnection);
  running.push(conn);
  await conn.start();
  return conn;
}

const bodies = (conn: TestConnection) => conn.host.received.map((m) => m.body);
const storedBodies = async (conn: TestConnection, chatId: string) => {
  const conversationId = await inbound.conversationOfChat(ctx.db, conn.connectionId, chatId);
  if (!conversationId) return [];
  const rows = await ctx.db.select({ body: messages.body, kind: messages.kind }).from(messages).where(eq(messages.conversationId, conversationId)).orderBy(messages.sortAt, messages.seq);
  return rows.filter((r) => r.kind !== "reaction").map((r) => r.body);
};
const cursorOf = async (conn: TestConnection) => (await ctx.db.select({ c: connections.syncCursor }).from(connections).where(eq(connections.id, conn.connectionId)))[0]!.c;

describe("rooms and identities", () => {
  it("joins a ghost's invite and its first message is a conversation with the ghost's identity; a bridge-bot invite is ignored (trap 18)", async () => {
    const conn = await connect("instagram");
    expect(conn.host.statuses.at(-1)).toMatchObject({ status: "connected", selfExternalId: `@instagram_${selfSuffix}:${matrixEnv().serverName}` });
    const bot = await registerMatrixUser("instagrambot");
    const botRoom = await bot.createRoom([conn.userId]);
    const ghost = await registerGhost("instagram");
    const room = await ghost.createRoom([conn.userId], { is_direct: true });
    await waitFor(async () => (await ghost.api<{ joined: Record<string, unknown> }>("GET", `/_matrix/client/v3/rooms/${encodeURIComponent(room)}/joined_members`)).joined[conn.userId], 15_000, "join");
    await ghost.text(room, "hello from the network");
    await waitFor(() => conn.host.received.length >= 1, 15_000, "first message");
    expect(conn.host.received[0]).toMatchObject({ chat: { externalId: ghost.userId, displayName: "Ana Exemplo" }, fromMe: false, body: "hello from the network" });
    const [identity] = await ctx.db.select().from(identities).where(and(eq(identities.connectionId, conn.connectionId), eq(identities.externalId, ghost.userId)));
    expect(identity).toMatchObject({ displayName: "Ana Exemplo", isGroup: false });
    const botMembers = await bot.api<{ joined: Record<string, unknown> }>("GET", `/_matrix/client/v3/rooms/${encodeURIComponent(botRoom)}/joined_members`);
    expect(botMembers.joined[conn.userId]).toBeUndefined();
  });

  it("the own-account ghost is not the contact and its messages are ours (trap 1)", async () => {
    const conn = await connect("instagram");
    const ghost = await registerGhost("instagram");
    const self = await registerGhost("instagram", "Owner", selfSuffix);
    const room = await ghost.createRoom([conn.userId, self.userId]);
    await self.join(room);
    await ghost.text(room, "from the contact");
    await self.text(room, "from my phone");
    await waitFor(() => conn.host.received.length >= 2, 15_000, "two messages");
    expect(conn.host.received.map((m) => [m.chat.externalId, m.fromMe, m.ack])).toEqual([
      [ghost.userId, false, undefined],
      [ghost.userId, true, 2],
    ]);
    expect(conn.host.received.every((m) => !m.chat.isGroup)).toBe(true);
  });

  it("a room with two ghosts is a group keyed by the room; renames and a leave keep it a group (trap 17)", async () => {
    const conn = await connect("telegram");
    const ana = await registerGhost("telegram", "Ana Exemplo");
    const bia = await registerGhost("telegram", "Bia Exemplo");
    const carla = await registerGhost("telegram", "Carla Exemplo");
    const room = await ana.createRoom([conn.userId, bia.userId, carla.userId]);
    await ana.api("PUT", `/_matrix/client/v3/rooms/${encodeURIComponent(room)}/state/m.room.name/`, { name: "Family" });
    await bia.join(room);
    await carla.join(room);
    await ana.text(room, "one");
    await bia.text(room, "two");
    await waitFor(() => conn.host.received.length >= 2, 15_000, "group messages");
    expect(conn.host.received.map((m) => [m.chat.externalId, m.chat.isGroup, m.chat.displayName, m.author?.externalId])).toEqual([
      [room, true, "Family", ana.userId],
      [room, true, "Family", bia.userId],
    ]);
    await bia.setDisplayName("Bia Renamed");
    await carla.leave(room);
    await bia.leave(room);
    await ana.text(room, "three");
    await waitFor(() => conn.host.received.length >= 3, 15_000, "after leave");
    expect(conn.host.received[2]!.chat).toMatchObject({ externalId: room, isGroup: true });
  });

  it("an encrypted event is dropped and logged, without names, ids of people or bodies in the log (trap 5)", async () => {
    const conn = await connect("telegram");
    const ghost = await registerGhost("telegram");
    const room = await ghost.createRoom([conn.userId]);
    await waitFor(async () => (await ghost.api<{ joined: Record<string, unknown> }>("GET", `/_matrix/client/v3/rooms/${encodeURIComponent(room)}/joined_members`)).joined[conn.userId], 15_000, "join");
    await ghost.send(room, { algorithm: "m.megolm.v1.aes-sha2", ciphertext: "AAAA", session_id: "s", sender_key: "k", device_id: "D" }, "m.room.encrypted");
    await ghost.text(room, "secret plans of Ana");
    await waitFor(() => conn.host.received.length >= 1, 15_000, "text");
    expect(bodies(conn)).toEqual(["secret plans of Ana"]);
    const dropped = conn.host.logs.find((l) => l.msg === "matrix events dropped" && l.level === "warn");
    expect((dropped?.data as { dropped?: Record<string, number> })?.dropped).toMatchObject({ "m.room.encrypted": 1 });
    const logText = JSON.stringify(conn.host.logs);
    for (const personal of [ghost.userId, "Ana Exemplo", "secret plans", room]) expect(logText).not.toContain(personal);
  });
});

describe("cursor, restarts and gaps", () => {
  it("holds the cursor on a failing event until it is quarantined; a restart resumes without loss or duplicates (trap 2)", async () => {
    const conn = await connect("telegram");
    const ghost = await registerGhost("telegram");
    const room = await ghost.createRoom([conn.userId]);
    await ghost.text(room, "before");
    await waitFor(() => bodies(conn).includes("before"), 15_000, "before");
    conn.host.failWhen = (m) => m.body === "poison";
    MATRIX_LIMITS.quarantineWindowMs = 4_000;
    await ghost.text(room, "poison");
    await ghost.text(room, "after");
    // Still failing, inside the window: the loop retries the same batch and the cursor stays where it was.
    const attempts = async () => (await ctx.db.select().from(matrixDeadLetters))[0]?.attempts ?? 0;
    await waitFor(async () => (await attempts()) >= 1, 15_000, "first failure");
    const held = await cursorOf(conn);
    // Sent after the failing batch was answered: Synapse caches the answer for the same `since`, so it waits too.
    await ghost.text(room, "later");
    await waitFor(async () => (await attempts()) >= 3, 10_000, "retries");
    expect(await cursorOf(conn)).toBe(held);
    expect(bodies(conn)).not.toContain("poison");
    expect(bodies(conn)).not.toContain("later");
    await waitFor(async () => (await ctx.db.select().from(matrixDeadLetters).where(eq(matrixDeadLetters.quarantined, true))).length === 1, 20_000, "quarantine");
    await waitFor(async () => (await cursorOf(conn)) !== held, 15_000, "cursor moves");
    await waitFor(() => bodies(conn).includes("later"), 15_000, "later");

    // Restart from before the poison event: the quarantine is read back and the event stays skipped.
    conn.host.failWhen = null;
    await conn.stop();
    await ghost.text(room, "while stopped");
    await conn.host.saveCursor(held);
    await conn.start();
    await waitFor(() => bodies(conn).includes("while stopped"), 15_000, "resumed");
    await ghost.text(room, "after restart");
    await waitFor(() => bodies(conn).includes("after restart"), 15_000, "live again");
    expect(await storedBodies(conn, ghost.userId)).toEqual(["before", "after", "later", "while stopped", "after restart"]);
    expect(conn.host.received.filter((m) => m.body === "poison")).toHaveLength(0);
  });

  it("rebuilds the room map after a restart (full state): a send with no new event goes to the right room (trap 3)", async () => {
    const conn = await connect("telegram");
    const ghost = await registerGhost("telegram");
    const room = await ghost.createRoom([conn.userId]);
    await ghost.text(room, "hi");
    await waitFor(() => conn.host.received.length >= 1, 15_000, "hi");
    await conn.stop();
    await conn.start();
    const conversationId = (await inbound.conversationOfChat(ctx.db, conn.connectionId, ghost.userId))!;
    await conn.driver.sendText({ connectionId: conn.connectionId, conversationId, chatId: ghost.userId, isGroup: false }, "back again", { clientId: "c-restart" });
    const seen = await ghost.messages(room);
    expect(seen.some((e) => e.content.body === "back again" && e.sender === conn.userId)).toBe(true);
    expect(bridge.requests.some((r) => r.path.includes("create_dm"))).toBe(false);
  });

  it("an orphan portal after a new login is not used for sending (trap 4)", async () => {
    const conn = await connect("telegram");
    const ghost = await registerGhost("telegram");
    const newer = await ghost.createRoom([conn.userId]);
    await ghost.text(newer, "in the room the bridge uses now");
    await waitFor(() => conn.host.received.length >= 1, 15_000, "first room");
    const orphan = await ghost.createRoom([conn.userId]);
    await ghost.text(orphan, "old portal");
    await waitFor(() => conn.host.received.length >= 2, 15_000, "second room");
    await ghost.text(newer, "newest from the network");
    await waitFor(() => conn.host.received.length >= 3, 15_000, "third");
    const target = { connectionId: conn.connectionId, conversationId: "x", chatId: ghost.userId, isGroup: false };
    await conn.driver.sendText(target, "to the live room", { clientId: "c-live-1" });
    // After a restart both rooms arrive in one batch, in any order.
    await conn.stop();
    await conn.start();
    await conn.driver.sendText(target, "to the live room again", { clientId: "c-live-2" });
    const ourTexts = async (roomId: string) => (await ghost.messages(roomId)).filter((e) => e.sender === conn.userId && e.type === "m.room.message").map((e) => e.content.body);
    const live = await ourTexts(newer);
    const old = await ourTexts(orphan);
    expect(live).toEqual(expect.arrayContaining(["to the live room", "to the live room again"]));
    expect(old).toEqual([]);
  });

  it("recovers a gap longer than one sync page, oldest first (trap 19)", async () => {
    const conn = await connect("telegram");
    const ghost = await registerGhost("telegram");
    const room = await ghost.createRoom([conn.userId]);
    await ghost.text(room, "start");
    await waitFor(() => bodies(conn).includes("start"), 15_000, "start");
    await conn.stop();
    const sent = Array.from({ length: 150 }, (_, i) => `gap ${i + 1}`);
    for (const body of sent) await ghost.text(room, body);
    await conn.start();
    await waitFor(() => bodies(conn).includes("gap 150"), 30_000, "gap recovered");
    const firstSeen = [...new Set(bodies(conn).filter((b): b is string => !!b && b.startsWith("gap ")))];
    expect(firstSeen).toEqual(sent);
    expect(await storedBodies(conn, ghost.userId)).toEqual(["start", ...sent]);
  });
});

describe("edits and deletes from the network", () => {
  it("an edit is applied once even when delivered twice; an unchanged edit is skipped; a redaction deletes (trap 10)", async () => {
    const conn = await connect("messenger");
    const ghost = await registerGhost("messenger");
    const room = await ghost.createRoom([conn.userId]);
    const original = await ghost.text(room, "first text");
    await waitFor(() => conn.host.received.length >= 1, 15_000, "original");
    const edit = { msgtype: "m.text", body: "* second text", "m.new_content": { msgtype: "m.text", body: "second text" }, "m.relates_to": { rel_type: "m.replace", event_id: original } };
    await ghost.send(room, edit);
    await ghost.send(room, edit);
    await ghost.text(room, "marker");
    await waitFor(() => bodies(conn).includes("marker"), 15_000, "marker");
    expect(conn.host.edits.filter((e) => e.id === original)).toHaveLength(2);
    expect(await ctx.db.select().from(messageEdits).where(eq(messageEdits.messageId, original))).toHaveLength(1);
    const [row] = await ctx.db.select({ body: messages.body }).from(messages).where(eq(messages.id, original));
    expect(row!.body).toBe("second text");

    await ghost.redact(room, original);
    await waitFor(async () => (await ctx.db.select({ d: messages.isDeleted }).from(messages).where(eq(messages.id, original)))[0]?.d === true, 15_000, "deleted");
  });
});

describe("logout", () => {
  it("logs out on the bridge and ends every Matrix session, also for a connection that is not running", async () => {
    bridge.on(`POST /_matrix/provision/v3/logout/${selfSuffix}`, () => ({ body: {} }));
    const conn = await connect("telegram");
    const token = (await conn.host.loadSecret())!;
    running.splice(running.indexOf(conn), 1);
    await conn.driver.stop(conn.connectionId, { logout: true });
    expect(bridge.requests.filter((r) => r.method === "POST" && r.path.endsWith(`/logout/${selfSuffix}`))).toHaveLength(1);
    const res = await fetch(`${matrixEnv().url}/_matrix/client/v3/account/whoami`, { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(401);
    // Not running: the account is still reachable by its derived id and password.
    await conn.driver.stop(conn.connectionId, { logout: true });
    expect(bridge.requests.filter((r) => r.method === "POST" && r.path.endsWith(`/logout/${selfSuffix}`))).toHaveLength(2);
  });
});

describe("Discord rooms", () => {
  it("concurrent starts with one Discord user create one room; a user who never joins fails in time (trap 6)", async () => {
    const conn = await connect("discord");
    const ghost = await registerGhost("discord");
    const joiner = (async () => {
      const [room] = await waitFor(async () => {
        const invites = await ghost.invites();
        return invites.length ? invites : null;
      }, 15_000, "invite");
      await ghost.join(room!);
    })();
    const [a, b] = await Promise.all([conn.driver.resolveAddress!(conn.connectionId, ghost.suffix), conn.driver.resolveAddress!(conn.connectionId, ghost.userId), joiner]);
    expect(a).toEqual({ externalId: ghost.userId, displayName: null });
    expect(b).toEqual(a);
    expect(await ghost.invites()).toEqual([]);
    const rooms = await ghost.api<{ joined_rooms: string[] }>("GET", "/_matrix/client/v3/joined_rooms");
    expect(rooms.joined_rooms).toHaveLength(1);

    const silent = await registerGhost("discord", "Nobody");
    const started = Date.now();
    await expect(conn.driver.resolveAddress!(conn.connectionId, silent.suffix)).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(15_000);
  });
});
