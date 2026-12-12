import { and, eq } from "drizzle-orm";
import { Readable } from "node:stream";
import { beforeEach, describe, expect, it } from "vitest";
import { conversations, identities, mediaFiles, messages } from "../../db/schema.js";
import { storeMedia } from "../../lib/media.js";
import { inboundText, insertConnection } from "../../test/conversations.js";
import { type Inject, useTestApp } from "../../test/helpers.js";
import { applyDelete, applyEdit, receiveMessage, resolveConversation, resolveIdentity, updateAck } from "./inbound.js";

const ctx = useTestApp();
let owner: { inject: Inject };
let connectionId: string;
const CHAT = "5511990000001@test";
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);

beforeEach(async () => {
  owner = await ctx.signUpOwner();
  connectionId = await insertConnection(ctx.db);
});

async function createPerson(firstName: string, contactPoints: Array<{ kind: string; value: string }>, inject = owner.inject) {
  const res = await inject({ method: "POST", url: "/api/v1/people", payload: { firstName, contactPoints } });
  expect(res.statusCode).toBe(201);
  return res.json().id as string;
}

async function conversation(id: string) {
  const res = await owner.inject({ url: `/api/v1/conversations/${id}` });
  expect(res.statusCode).toBe(200);
  return res.json();
}

describe("receiveMessage", () => {
  it("ends concurrent first messages of a new sender in one identity and one conversation", async () => {
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => receiveMessage(ctx.db, connectionId, inboundText({ id: `m${i}` }))));
    expect(new Set(results.map((r) => r.conversationId)).size).toBe(1);
    expect(await ctx.db.$count(identities)).toBe(1);
    expect(await ctx.db.$count(conversations)).toBe(1);
    expect(await ctx.db.$count(messages)).toBe(12);
  });

  it("is idempotent by conversation and message id; the same id in another conversation is another message", async () => {
    const first = await receiveMessage(ctx.db, connectionId, inboundText({ id: "same" }));
    const again = await receiveMessage(ctx.db, connectionId, inboundText({ id: "same", body: "changed" }));
    const other = await receiveMessage(ctx.db, connectionId, inboundText({ id: "same", chat: { externalId: "other@test" } }));
    expect([first.stored, again.stored, other.stored]).toEqual([true, false, true]);
    expect(other.conversationId).not.toBe(first.conversationId);
    const [row] = await ctx.db.select().from(messages).where(and(eq(messages.conversationId, first.conversationId), eq(messages.id, "same")));
    expect(row!.body).toBe("Olá, tudo bem?");
  });

  it("moves the ack only forward and never demotes an accepted message to failed", async () => {
    const { conversationId } = await receiveMessage(ctx.db, connectionId, inboundText({ id: "out", fromMe: true, ack: 2 }));
    const ackOf = async (id: string) =>
      (await ctx.db.select({ ack: messages.ack }).from(messages).where(and(eq(messages.conversationId, conversationId), eq(messages.id, id))))[0]!.ack;
    await updateAck(ctx.db, connectionId, { chatId: CHAT, id: "out" }, 1);
    expect(await ackOf("out")).toBe(2);
    await updateAck(ctx.db, connectionId, { chatId: CHAT, id: "out" }, -1);
    expect(await ackOf("out")).toBe(2);
    await updateAck(ctx.db, connectionId, { chatId: CHAT, id: "out" }, 4);
    expect(await ackOf("out")).toBe(4);

    await receiveMessage(ctx.db, connectionId, inboundText({ id: "weak", fromMe: true, ack: 1 }));
    await updateAck(ctx.db, connectionId, { chatId: CHAT, id: "weak" }, -1);
    expect(await ackOf("weak")).toBe(-1);
    await updateAck(ctx.db, connectionId, { chatId: CHAT, id: "weak" }, 3);
    expect(await ackOf("weak")).toBe(3);
    // A repeated delivery carrying a newer ack moves it too.
    await receiveMessage(ctx.db, connectionId, inboundText({ id: "out", fromMe: true, ack: 5 }));
    expect(await ackOf("out")).toBe(5);
  });

  it("moves last_message_at only forward", async () => {
    const recent = minutesAgo(1);
    const { conversationId } = await receiveMessage(ctx.db, connectionId, inboundText({ id: "new", sentAt: recent }));
    await receiveMessage(ctx.db, connectionId, inboundText({ id: "old", sentAt: minutesAgo(60) }));
    const conv = await conversation(conversationId);
    expect(conv.lastMessageAt).toBe(recent.toISOString());
    expect(conv.lastMessage.id).toBe("new");
  });

  it("marks an identity first seen through storeMedia as a group when its message says so", async () => {
    const identity = await resolveIdentity(ctx.db, connectionId, { externalId: "group@test" });
    const { mediaId } = await storeMedia(ctx.db, ctx.app.media, await resolveConversation(ctx.db, identity), Readable.from([Buffer.from("x")]), { mime: "image/png" });
    const { conversationId } = await receiveMessage(
      ctx.db,
      connectionId,
      inboundText({ chat: { externalId: "group@test", displayName: "Família", isGroup: true }, author: { externalId: "a@test" }, kind: "image", mediaId }),
    );
    expect(await ctx.db.$count(mediaFiles)).toBe(1);
    expect((await conversation(conversationId)).identity).toMatchObject({ isGroup: true, displayName: "Família" });
  });

  it("applies edits with history and deletes, scoped by chat", async () => {
    const { conversationId } = await receiveMessage(ctx.db, connectionId, inboundText({ id: "e1", body: "first" }));
    const by = { fromMe: false };
    await applyEdit(ctx.db, connectionId, { chatId: CHAT, id: "e1", by }, "second");
    await applyEdit(ctx.db, connectionId, { chatId: CHAT, id: "e1", by }, "second");
    await applyEdit(ctx.db, connectionId, { chatId: "nobody@test", id: "e1", by }, "lost");
    let res = await owner.inject({ url: `/api/v1/conversations/${conversationId}/messages` });
    const [edited] = res.json().items;
    expect(edited).toMatchObject({ body: "second", isEdited: true, edits: [{ body: "first" }] });
    await applyDelete(ctx.db, connectionId, { chatId: CHAT, id: "e1", by });
    res = await owner.inject({ url: `/api/v1/conversations/${conversationId}/messages` });
    expect(res.json().items[0]).toMatchObject({ isDeleted: true, body: null });
  });

  it("applies an edit or delete only from the message's author", async () => {
    const group = { externalId: "group@test", isGroup: true };
    const { conversationId } = await receiveMessage(ctx.db, connectionId, inboundText({ id: "g1", chat: group, author: { externalId: "ana@test" }, body: "da Ana" }));
    await receiveMessage(ctx.db, connectionId, inboundText({ id: "g2", chat: group, fromMe: true, body: "meu" }));
    const ref = (id: string, by: { fromMe: boolean; authorExternalId?: string | null }) => ({ chatId: "group@test", id, by });
    // Another participant, or someone claiming our own message, changes nothing.
    expect(await applyDelete(ctx.db, connectionId, ref("g1", { fromMe: false, authorExternalId: "bruno@test" }))).toBe("ignored");
    expect(await applyEdit(ctx.db, connectionId, ref("g2", { fromMe: false, authorExternalId: "ana@test" }), "hacked")).toBe("ignored");
    expect(await applyEdit(ctx.db, connectionId, ref("g1", { fromMe: true }), "hacked")).toBe("ignored");
    let items = (await owner.inject({ url: `/api/v1/conversations/${conversationId}/messages` })).json().items;
    expect(items.map((m: { body: string; isDeleted: boolean }) => [m.body, m.isDeleted])).toEqual([
      ["meu", false],
      ["da Ana", false],
    ]);
    await applyEdit(ctx.db, connectionId, ref("g2", { fromMe: true }), "meu editado");
    await applyDelete(ctx.db, connectionId, ref("g1", { fromMe: false, authorExternalId: "ana@test" }));
    items = (await owner.inject({ url: `/api/v1/conversations/${conversationId}/messages` })).json().items;
    expect(items.map((m: { body: string; isDeleted: boolean }) => [m.body, m.isDeleted])).toEqual([
      ["meu editado", false],
      [null, true],
    ]);
  });
});

describe("unread", () => {
  it("counts inbound messages after our last message, the last read and 7 days ago", async () => {
    const { conversationId } = await receiveMessage(ctx.db, connectionId, inboundText({ id: "week-old", sentAt: minutesAgo(8 * 24 * 60) }));
    expect((await conversation(conversationId)).unreadCount).toBe(0);
    await receiveMessage(ctx.db, connectionId, inboundText({ id: "a", sentAt: minutesAgo(30) }));
    await receiveMessage(ctx.db, connectionId, inboundText({ id: "b", sentAt: minutesAgo(29) }));
    expect((await conversation(conversationId)).unreadCount).toBe(2);
    await receiveMessage(ctx.db, connectionId, inboundText({ id: "mine", fromMe: true, sentAt: minutesAgo(20) }));
    expect((await conversation(conversationId)).unreadCount).toBe(0);
    await receiveMessage(ctx.db, connectionId, inboundText({ id: "c", sentAt: minutesAgo(10) }));
    // Neither reaction counts, and our own reaction does not reset the count.
    await receiveMessage(ctx.db, connectionId, inboundText({ id: "r1", kind: "reaction", quotedId: "mine", body: "👍", sentAt: minutesAgo(9) }));
    await receiveMessage(ctx.db, connectionId, inboundText({ id: "r2", kind: "reaction", fromMe: true, quotedId: "c", body: "❤️", sentAt: minutesAgo(8) }));
    expect((await conversation(conversationId)).unreadCount).toBe(1);
    const unread = await owner.inject({ url: "/api/v1/conversations/unread" });
    expect(unread.json().items).toEqual([{ id: conversationId, unreadCount: 1 }]);

    const read = await owner.inject({ method: "POST", url: `/api/v1/conversations/${conversationId}/read` });
    expect(read.json()).toMatchObject({ unreadCount: 0 });
    expect(read.json().clearedAt).not.toBeNull();
    expect((await owner.inject({ url: "/api/v1/conversations/unread" })).json().items).toEqual([]);
  });

  // Contract change of v0.2 review: history never counts (it used to count when under two minutes old).
  it("never counts history, and history of our own old messages does not hide what arrived", async () => {
    const { conversationId } = await receiveMessage(ctx.db, connectionId, inboundText({ id: "live", sentAt: minutesAgo(5) }));
    await receiveMessage(ctx.db, connectionId, inboundText({ id: "h1", history: true, sentAt: minutesAgo(30) }));
    await receiveMessage(ctx.db, connectionId, inboundText({ id: "h2", history: true, sentAt: new Date(Date.now() - 30_000) }));
    await receiveMessage(ctx.db, connectionId, inboundText({ id: "h-mine", fromMe: true, history: true, sentAt: minutesAgo(24 * 60) }));
    expect((await conversation(conversationId)).unreadCount).toBe(1);
  });

  it("counts a reply in the same second as our send, and sorts it below our message", async () => {
    // WhatsApp gives whole seconds; our own sends carry milliseconds.
    const second = Math.floor(Date.now() / 1000) * 1000 - 60_000;
    const { conversationId } = await receiveMessage(ctx.db, connectionId, inboundText({ id: "mine", fromMe: true, sentAt: new Date(second + 700) }));
    await receiveMessage(ctx.db, connectionId, inboundText({ id: "reply", sentAt: new Date(second) }));
    const conv = await conversation(conversationId);
    expect(conv.unreadCount).toBe(1);
    expect(conv.lastMessage.id).toBe("reply");
    const res = await owner.inject({ url: `/api/v1/conversations/${conversationId}/messages` });
    expect(res.json().items.map((m: { id: string }) => m.id)).toEqual(["reply", "mine"]);
  });

  it("counts messages delivered late, after the owner read and after our send, though written before", async () => {
    const { conversationId } = await receiveMessage(ctx.db, connectionId, inboundText({ id: "a", sentAt: minutesAgo(30) }));
    await receiveMessage(ctx.db, connectionId, inboundText({ id: "mine", fromMe: true, sentAt: minutesAgo(20) }));
    await owner.inject({ method: "POST", url: `/api/v1/conversations/${conversationId}/read` });
    expect((await conversation(conversationId)).unreadCount).toBe(0);
    // The application was offline: these were written before our send and before the read, and arrive now.
    await receiveMessage(ctx.db, connectionId, inboundText({ id: "late-1", sentAt: minutesAgo(25) }));
    await receiveMessage(ctx.db, connectionId, inboundText({ id: "late-2", sentAt: minutesAgo(15) }));
    expect((await conversation(conversationId)).unreadCount).toBe(2);
    expect((await owner.inject({ url: "/api/v1/conversations/unread" })).json().items).toEqual([{ id: conversationId, unreadCount: 2 }]);
    // Ordered by channel time all the same.
    const res = await owner.inject({ url: `/api/v1/conversations/${conversationId}/messages` });
    expect(res.json().items.map((m: { id: string }) => m.id)).toEqual(["late-2", "mine", "late-1", "a"]);
  });

  it("pages messages of the same second in arrival order, never skipping or repeating one", async () => {
    const at = minutesAgo(3);
    // Ids sort opposite to arrival, so only the arrival order can give the expected result.
    const arrival = ["g", "f", "e", "d", "c", "b", "a"].map((l) => `same-${l}`);
    let conversationId = "";
    for (const id of arrival) ({ conversationId } = await receiveMessage(ctx.db, connectionId, inboundText({ id, sentAt: at })));
    const seen: string[] = [];
    let before = "";
    for (;;) {
      const page = (await owner.inject({ url: `/api/v1/conversations/${conversationId}/messages?limit=3${before && `&before=${before}`}` })).json();
      seen.push(...page.items.map((m: { id: string }) => m.id));
      if (!page.hasOlder) break;
      before = seen.at(-1)!;
    }
    expect(seen).toEqual([...arrival].reverse());
    const around = (await owner.inject({ url: `/api/v1/conversations/${conversationId}/messages?limit=4&around=same-d` })).json();
    expect(around.items.map((m: { id: string }) => m.id)).toEqual(["same-b", "same-c", "same-d", "same-e"]);
  });
});

describe("reactions", () => {
  it("replaces a reaction of the same author, removes it when empty and never becomes the preview", async () => {
    const { conversationId } = await receiveMessage(ctx.db, connectionId, inboundText({ id: "target", sentAt: minutesAgo(5) }));
    const before = await conversation(conversationId);
    const react = (body: string) =>
      receiveMessage(ctx.db, connectionId, inboundText({ id: `r-${body || "none"}`, kind: "reaction", quotedId: "target", body, sentAt: new Date() }));
    await react("👍");
    await react("😂");
    let res = await owner.inject({ url: `/api/v1/conversations/${conversationId}/messages` });
    expect(res.json().items).toHaveLength(1);
    expect(res.json().items[0].reactions).toEqual([{ emoji: "😂", fromMe: false, authorId: null }]);
    const after = await conversation(conversationId);
    expect(after.lastMessageAt).toBe(before.lastMessageAt);
    expect(after.lastMessage.id).toBe("target");
    await react("");
    res = await owner.inject({ url: `/api/v1/conversations/${conversationId}/messages` });
    expect(res.json().items[0].reactions).toEqual([]);
  });
});

describe("people and identities", () => {
  it("links a new identity to the only live person with the phone, ninth digit or not", async () => {
    const personId = await createPerson("Ana", [{ kind: "phone", value: "+55 11 99000-0001" }]);
    const { conversationId } = await receiveMessage(ctx.db, connectionId, inboundText({ chat: { externalId: "a@test", phone: "551190000001" } }));
    expect((await conversation(conversationId)).person).toEqual({ id: personId, displayName: "Ana" });
  });

  it("links by e-mail, and leaves ambiguous matches and people in the trash alone", async () => {
    const byEmail = await createPerson("Bia", [{ kind: "email", value: "Bia@Example.com" }]);
    const viaEmail = await receiveMessage(ctx.db, connectionId, inboundText({ chat: { externalId: "b@test", email: "bia@example.com" } }));
    expect((await conversation(viaEmail.conversationId)).person?.id).toBe(byEmail);

    await createPerson("Caio", [{ kind: "phone", value: "11 98000-0002" }]);
    await createPerson("Carla", [{ kind: "phone", value: "+55 (11) 98000-0002" }]);
    const ambiguous = await receiveMessage(ctx.db, connectionId, inboundText({ chat: { externalId: "c@test", phone: "5511980000002" } }));
    expect((await conversation(ambiguous.conversationId)).person).toBeNull();

    const trashed = await createPerson("Davi", [{ kind: "phone", value: "+55 11 97000-0003" }]);
    await owner.inject({ method: "DELETE", url: `/api/v1/people/${trashed}` });
    const toTrashed = await receiveMessage(ctx.db, connectionId, inboundText({ chat: { externalId: "d@test", phone: "5511970000003" } }));
    expect((await conversation(toTrashed.conversationId)).person).toBeNull();
  });

  it("never links again after the owner unlinked", async () => {
    await createPerson("Ana", [{ kind: "phone", value: "+55 11 99000-0001" }]);
    const { conversationId } = await receiveMessage(ctx.db, connectionId, inboundText());
    const unlinked = await owner.inject({ method: "DELETE", url: `/api/v1/conversations/${conversationId}/person` });
    expect(unlinked.json().person).toBeNull();
    await receiveMessage(ctx.db, connectionId, inboundText());
    expect((await conversation(conversationId)).person).toBeNull();
  });

  it("moves identities to the survivor of a merge", async () => {
    const survivor = await createPerson("Ana", []);
    const merged = await createPerson("Ana Exemplo", [{ kind: "phone", value: "+55 11 99000-0001" }]);
    const { conversationId } = await receiveMessage(ctx.db, connectionId, inboundText());
    expect((await conversation(conversationId)).person?.id).toBe(merged);
    const res = await owner.inject({ method: "POST", url: `/api/v1/people/${survivor}/merge`, payload: { otherId: merged } });
    expect(res.statusCode).toBe(200);
    expect((await conversation(conversationId)).person?.id).toBe(survivor);
  });

  it("keeps the conversation when its person is deleted for good", async () => {
    const personId = await createPerson("Ana", [{ kind: "phone", value: "+55 11 99000-0001" }]);
    const { conversationId } = await receiveMessage(ctx.db, connectionId, inboundText());
    await owner.inject({ method: "DELETE", url: `/api/v1/people/${personId}` });
    // While in the trash the person is hidden from the conversation.
    expect((await conversation(conversationId)).person).toBeNull();
    const purge = await owner.inject({ method: "DELETE", url: `/api/v1/trash/people/${personId}` });
    expect(purge.statusCode).toBe(204);
    const [identity] = await ctx.db.select().from(identities);
    expect(identity!.personId).toBeNull();
    expect((await conversation(conversationId)).identity.externalId).toBe(CHAT);
  });
});
