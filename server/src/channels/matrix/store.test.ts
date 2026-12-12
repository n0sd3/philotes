// What the Matrix channel relies on in the database: dead letters, acks through a message, reactions by event id,
// edits that change nothing.
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { matrixDeadLetters, messageEdits, messages } from "../../db/schema.js";
import * as inbound from "../../modules/conversations/inbound.js";
import { inboundText, insertConnection } from "../../test/conversations.js";
import { useTestApp } from "../../test/helpers.js";
import { silentLogger } from "../../test/matrix.js";
import { DeadLetters } from "./deadLetter.js";
import { MatrixHttpError } from "./http.js";
import { MATRIX_LIMITS } from "./networks.js";

const ctx = useTestApp();
const silent = silentLogger;
const MIN = 60_000;
const CHAT = { externalId: "@telegram_100:philotes.test", displayName: "Ana Exemplo" };

describe("dead letters (trap 2)", () => {
  it("quarantine needs both the attempts and the time window; it survives a restart", async () => {
    const connectionId = await insertConnection(ctx.db, "telegram");
    let now = 1_000_000;
    const letters = new DeadLetters(ctx.db, connectionId, silent, () => now);
    const fail = () => letters.recordFailure("$poison", "!r", new Error("x".repeat(900)));
    for (let i = 0; i < 4; i++) {
      expect(await fail()).toBe(false);
      now += 10 * MIN;
    }
    // Five attempts and well past five minutes.
    expect(await fail()).toBe(true);
    expect(letters.isQuarantined("$poison")).toBe(true);
    const [row] = await ctx.db.select().from(matrixDeadLetters).where(eq(matrixDeadLetters.eventId, "$poison"));
    expect(row).toMatchObject({ attempts: 5, quarantined: true, roomId: "!r" });
    expect(row!.lastError).toHaveLength(500);

    const fast = new DeadLetters(ctx.db, connectionId, silent, () => now);
    for (let i = 0; i < 8; i++) expect(await fast.recordFailure("$burst", "!r", new Error("x"))).toBe(false);

    const restarted = new DeadLetters(ctx.db, connectionId, silent, () => now);
    await restarted.rehydrate();
    expect(restarted.isQuarantined("$poison")).toBe(true);
    expect(restarted.isQuarantined("$burst")).toBe(false);
    // The count carried over: one more failure past the window quarantines it.
    now += 5 * MIN;
    expect(await restarted.recordFailure("$burst", "!r", new Error("x"))).toBe(true);
  });

  it("infrastructure never counts; an event without an id never does; a success clears the count", async () => {
    const connectionId = await insertConnection(ctx.db, "telegram");
    let now = 0;
    const letters = new DeadLetters(ctx.db, connectionId, silent, () => now);
    for (let i = 0; i < MATRIX_LIMITS.quarantineAttempts + 2; i++) {
      now += 10 * MIN;
      expect(await letters.recordFailure("$infra", "!r", new MatrixHttpError("GET", "/x", 503, null))).toBe(false);
      expect(await letters.recordFailure(undefined, "!r", new Error("x"))).toBe(false);
    }
    expect(await ctx.db.select().from(matrixDeadLetters)).toEqual([]);
    await letters.recordFailure("$once", "!r", new Error("x"));
    await letters.clear("$once");
    expect(await ctx.db.select().from(matrixDeadLetters)).toEqual([]);
  });
});

describe("conversation writes the Matrix channel uses", () => {
  async function sent(connectionId: string, id: string, sentAt: Date, extra: Partial<Parameters<typeof inbound.receiveMessage>[2]> = {}) {
    await inbound.receiveMessage(ctx.db, connectionId, inboundText({ id, chat: CHAT, fromMe: true, ack: 2, sentAt, ...extra }));
  }
  const ackOf = async (id: string) => (await ctx.db.select({ ack: messages.ack }).from(messages).where(eq(messages.id, id)))[0]?.ack;

  it("updateAckThrough moves our confirmed messages up to and including the given one", async () => {
    const connectionId = await insertConnection(ctx.db, "telegram");
    const t = Date.now();
    await sent(connectionId, "$a", new Date(t));
    await sent(connectionId, "$b", new Date(t + 1000));
    await sent(connectionId, "$c", new Date(t + 2000));
    await inbound.receiveMessage(ctx.db, connectionId, inboundText({ id: "$r", chat: CHAT, fromMe: true, kind: "reaction", body: "👍", quotedId: "$a", sentAt: new Date(t + 3000) }));
    await inbound.updateAckThrough(ctx.db, connectionId, CHAT.externalId, 4, "$b");
    expect([await ackOf("$a"), await ackOf("$b"), await ackOf("$c")]).toEqual([4, 4, 2]);
    await inbound.updateAckThrough(ctx.db, connectionId, CHAT.externalId, 3);
    expect([await ackOf("$a"), await ackOf("$b"), await ackOf("$c")]).toEqual([4, 4, 3]);
    // Unknown id: nothing moves; acks never go down.
    await inbound.updateAckThrough(ctx.db, connectionId, CHAT.externalId, 4, "$unknown");
    expect(await ackOf("$c")).toBe(3);
    expect(await ackOf("$r")).not.toBe(4);
  });

  it("a replaced reaction takes the newer event id, so a redaction of it removes the reaction", async () => {
    const connectionId = await insertConnection(ctx.db, "telegram");
    await inbound.receiveMessage(ctx.db, connectionId, inboundText({ id: "$t", chat: CHAT, fromMe: true, ack: 2 }));
    const react = (id: string, body: string) => inbound.receiveMessage(ctx.db, connectionId, inboundText({ id, chat: CHAT, kind: "reaction", body, quotedId: "$t" }));
    await react("$r1", "👍");
    await react("$r2", "❤️");
    const reactions = () => ctx.db.select({ id: messages.id, body: messages.body }).from(messages).where(eq(messages.kind, "reaction"));
    expect(await reactions()).toEqual([{ id: "$r2", body: "❤️" }]);
    // Replaying the older event changes nothing harmful.
    await react("$r2", "❤️");
    await inbound.applyDelete(ctx.db, connectionId, { chatId: CHAT.externalId, id: "$r2", by: { fromMe: false, authorExternalId: null } });
    expect(await reactions()).toEqual([]);
    const [target] = await ctx.db.select({ isDeleted: messages.isDeleted }).from(messages).where(eq(messages.id, "$t"));
    expect(target!.isDeleted).toBe(false);
  });

  it("an edit with the same text records nothing (trap 10)", async () => {
    const connectionId = await insertConnection(ctx.db, "telegram");
    await inbound.receiveMessage(ctx.db, connectionId, inboundText({ id: "$m", chat: CHAT, body: "first" }));
    const ref = { chatId: CHAT.externalId, id: "$m", by: { fromMe: false, authorExternalId: null } };
    await inbound.applyEdit(ctx.db, connectionId, ref, "second");
    await inbound.applyEdit(ctx.db, connectionId, ref, "second");
    const edits = await ctx.db.select().from(messageEdits).where(and(eq(messageEdits.messageId, "$m")));
    expect(edits).toHaveLength(1);
  });
});
