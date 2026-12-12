import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEMO_ECHO } from "../../channels/demo.js";
import { registerDriver } from "../../channels/registry.js";
import { CHANNEL_LIMITS } from "../../channels/runtime.js";
import { type ChannelDriver, type ChannelHost, ChannelRejectedError, type SendTarget } from "../../channels/types.js";
import { conversations, messages } from "../../db/schema.js";
import { inboundText, insertConnection } from "../../test/conversations.js";
import { type Inject, useTestApp } from "../../test/helpers.js";
import { receiveMessage } from "./inbound.js";
import { markInterruptedSends } from "./service.js";

// A driver whose answers each test decides.
const calls: string[] = [];
let behaviour: { send?: (target: SendTarget, text: string) => Promise<{ id: string; ack?: number; raw?: unknown }>; refuse?: boolean } = {};
let fakeHost: ChannelHost | undefined;
const fake: ChannelDriver = {
  channel: "fake",
  capabilities: { media: false, reactions: true, edit: true, delete: true, typing: false, readReceipts: false, pairing: [] },
  async start(_connection, host) {
    fakeHost = host;
    await host.setStatus("connected");
  },
  async stop() {},
  async sendText(target, text) {
    calls.push(`send:${text}`);
    return behaviour.send ? behaviour.send(target, text) : { id: `ch-${calls.length}` };
  },
  async editMessage(_target, id, text) {
    calls.push(`edit:${id}:${text}`);
    if (behaviour.refuse) throw new Error("refused");
  },
  async deleteMessage(_target, id) {
    calls.push(`delete:${id}`);
    if (behaviour.refuse) throw new Error("refused");
  },
  async sendReaction(_target, id, emoji) {
    calls.push(`react:${id}:${emoji}`);
  },
  async setBlocked(_target, blocked) {
    calls.push(`block:${blocked}`);
    if (behaviour.refuse) throw new Error("refused");
  },
};
registerDriver(fake);

const ctx = useTestApp();
let owner: { inject: Inject };
let connectionId: string;
let conversationId: string;

beforeEach(async () => {
  calls.length = 0;
  behaviour = {};
  owner = await ctx.signUpOwner();
  connectionId = await insertConnection(ctx.db, "fake");
  await ctx.app.channels.start(connectionId);
  ({ conversationId } = await receiveMessage(ctx.db, connectionId, inboundText({ id: "hello", sentAt: new Date(Date.now() - 60_000) })));
});

const send = (body: string, clientId = `c-${body}`) =>
  owner.inject({ method: "POST", url: `/api/v1/conversations/${conversationId}/messages`, payload: { clientId, body } });

describe("sending", () => {
  it("writes the message once per clientId and takes the channel's id", async () => {
    const first = await send("Oi", "client-1");
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({ id: "ch-1", clientId: "client-1", fromMe: true, ack: 1, body: "Oi", error: null });
    const again = await send("Oi", "client-1");
    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe("ch-1");
    expect(calls).toEqual(["send:Oi"]);
    const bad = await send("Oi", "not a valid id!");
    expect(bad.statusCode).toBe(400);
  });

  it("stores the channel's raw form of a sent message for later resends", async () => {
    behaviour.send = async () => ({ id: "ch-raw", raw: { key: { id: "ch-raw" }, message: { text: "x" } } });
    await send("raw", "client-raw");
    const [row] = await ctx.db.select({ raw: messages.raw }).from(messages).where(eq(messages.id, "ch-raw"));
    expect(row!.raw).toEqual({ key: { id: "ch-raw" }, message: { text: "x" } });
  });

  it("stores a refusal as failed and an unknown outcome as uncertain", async () => {
    behaviour.send = async () => {
      throw new ChannelRejectedError("not connected");
    };
    const failed = await send("one");
    expect(failed.json()).toMatchObject({ ack: -1, error: { message: "not connected" } });
    behaviour.send = async () => {
      throw new Error("timeout after the upload");
    };
    const uncertain = await send("two");
    expect(uncertain.json()).toMatchObject({ ack: 0, error: { message: "timeout after the upload", uncertain: true } });
    expect((await send("two")).json().id).toBe(uncertain.json().id);
    expect(calls).toEqual(["send:one", "send:two"]);
  });

  it("stores a send the channel does not answer in time as uncertain", async () => {
    const limit = CHANNEL_LIMITS.sendMs;
    CHANNEL_LIMITS.sendMs = 50;
    try {
      behaviour.send = () => new Promise(() => {});
      const res = await send("silence");
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ ack: 0, error: { uncertain: true } });
    } finally {
      CHANNEL_LIMITS.sendMs = limit;
    }
  });

  it("marks sends cut off by a stop as uncertain at boot, and nothing else", async () => {
    const row = (id: string, ack: number, error: { message: string; uncertain?: boolean } | null = null) => ({
      conversationId,
      id,
      clientId: id.replace("local:", ""),
      fromMe: true,
      body: id,
      ack,
      error,
      sentAt: new Date(),
    });
    await ctx.db.insert(messages).values([row("local:cut", 0), row("local:failed", -1, { message: "refused" }), row("local:unsure", 0, { message: "x", uncertain: true })]);
    await send("ok", "client-ok");
    expect(await markInterruptedSends(ctx.db)).toBe(1);
    const rows = await ctx.db.select({ id: messages.id, ack: messages.ack, error: messages.error }).from(messages).where(eq(messages.fromMe, true));
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(byId["local:cut"]).toMatchObject({ ack: 0, error: { uncertain: true } });
    expect(byId["local:failed"]).toMatchObject({ ack: -1, error: { message: "refused" } });
    expect(byId["local:unsure"]!.error).toEqual({ message: "x", uncertain: true });
    expect(byId["ch-1"]!.error).toBeNull();
  });

  it("keeps one row when the channel's echo arrives before the send returns", async () => {
    behaviour.send = async (target) => {
      await fakeHost!.receiveMessage(inboundText({ id: "ch-echo", chat: { externalId: target.chatId }, fromMe: true, body: "eco", ack: 2 }));
      return { id: "ch-echo", ack: 1 };
    };
    const res = await send("eco", "client-echo");
    expect(res.json()).toMatchObject({ id: "ch-echo", clientId: "client-echo", ack: 2 });
    expect(await ctx.db.$count(messages, eq(messages.body, "eco"))).toBe(1);
  });

  it("keeps our message's arrival place when a reply comes before the channel's echo", async () => {
    await owner.inject({ method: "POST", url: `/api/v1/conversations/${conversationId}/read` });
    behaviour.send = async (target) => {
      await fakeHost!.receiveMessage(inboundText({ id: "reply", chat: { externalId: target.chatId }, body: "resposta" }));
      await fakeHost!.receiveMessage(inboundText({ id: "ch-merge", chat: { externalId: target.chatId }, fromMe: true, body: "pergunta", ack: 2 }));
      return { id: "ch-merge", ack: 1 };
    };
    await send("pergunta", "client-merge");
    const conv = (await owner.inject({ url: `/api/v1/conversations/${conversationId}` })).json();
    expect(conv.unreadCount).toBe(1);
    const items = (await owner.inject({ url: `/api/v1/conversations/${conversationId}/messages` })).json().items;
    expect(items.slice(0, 2).map((m: { id: string }) => m.id)).toEqual(["reply", "ch-merge"]);
  });

  it("refuses to send to a blocked conversation and a channel that is not loaded", async () => {
    await owner.inject({ method: "PATCH", url: `/api/v1/conversations/${conversationId}`, payload: { blocked: true } });
    expect((await send("x")).json().error.code).toBe("CONVERSATION_BLOCKED");
    const gone = await insertConnection(ctx.db, "not-installed");
    const { conversationId: other } = await receiveMessage(ctx.db, gone, inboundText());
    const res = await owner.inject({ method: "POST", url: `/api/v1/conversations/${other}/messages`, payload: { clientId: "c-y", body: "y" } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("CHANNEL_UNAVAILABLE");
  });
});

describe("editing, deleting, reacting", () => {
  it("edits inside the window, keeps the history and ignores identical text", async () => {
    const { id } = (await send("first")).json();
    const url = `/api/v1/conversations/${conversationId}/messages/${id}`;
    const edited = await owner.inject({ method: "PATCH", url, payload: { body: "second" } });
    expect(edited.json()).toMatchObject({ body: "second", isEdited: true, edits: [{ body: "first" }] });
    await owner.inject({ method: "PATCH", url, payload: { body: "second" } });
    expect(calls.filter((c) => c.startsWith("edit"))).toEqual([`edit:${id}:second`]);

    behaviour.refuse = true;
    const refused = await owner.inject({ method: "PATCH", url, payload: { body: "third" } });
    expect(refused.statusCode).toBe(502);
    expect(refused.json().error.code).toBe("CHANNEL_REFUSED");
    behaviour.refuse = false;

    await ctx.db
      .update(messages)
      .set({ sentAt: sql`now() - interval '21 minutes'` })
      .where(and(eq(messages.conversationId, conversationId), eq(messages.id, id)));
    const late = await owner.inject({ method: "PATCH", url, payload: { body: "late" } });
    expect(late.statusCode).toBe(409);
    expect(late.json().error.code).toBe("EDIT_WINDOW_EXPIRED");
    const inbound = await owner.inject({ method: "PATCH", url: `/api/v1/conversations/${conversationId}/messages/hello`, payload: { body: "no" } });
    expect(inbound.json().error.code).toBe("MESSAGE_ACTION_NOT_ALLOWED");
  });

  it("deletes only after the channel accepted", async () => {
    const { id } = (await send("bye")).json();
    const url = `/api/v1/conversations/${conversationId}/messages/${id}`;
    behaviour.refuse = true;
    expect((await owner.inject({ method: "DELETE", url })).statusCode).toBe(502);
    let list = await owner.inject({ url: `/api/v1/conversations/${conversationId}/messages` });
    expect(list.json().items[0]).toMatchObject({ id, body: "bye", isDeleted: false });
    behaviour.refuse = false;
    expect((await owner.inject({ method: "DELETE", url })).statusCode).toBe(204);
    list = await owner.inject({ url: `/api/v1/conversations/${conversationId}/messages` });
    expect(list.json().items[0]).toMatchObject({ id, body: null, isDeleted: true });
  });

  it("refuses to delete a pending or uncertain send; removes a failed one locally only", async () => {
    await ctx.db.insert(messages).values({ conversationId, id: "local:pending", clientId: "pending", fromMe: true, body: "p", ack: 0, sentAt: new Date() });
    behaviour.send = async () => {
      throw new Error("timeout after the upload");
    };
    const uncertain = (await send("unsure")).json();
    behaviour.send = async () => {
      throw new ChannelRejectedError("not connected");
    };
    const failed = (await send("failed")).json();
    const del = (id: string) => owner.inject({ method: "DELETE", url: `/api/v1/conversations/${conversationId}/messages/${id}` });
    for (const id of ["local:pending", uncertain.id]) {
      const res = await del(id);
      expect(res.statusCode, id).toBe(409);
      expect(res.json().error.code).toBe("MESSAGE_ACTION_NOT_ALLOWED");
    }
    expect((await del(failed.id)).statusCode).toBe(204);
    expect(calls.filter((c) => c.startsWith("delete"))).toEqual([]);
    // The channel delivered it after all: its echo shows as its own message, not inside the deleted row.
    await receiveMessage(ctx.db, connectionId, inboundText({ id: "ch-late", fromMe: true, clientId: "c-failed", body: "failed" }));
    const items = (await owner.inject({ url: `/api/v1/conversations/${conversationId}/messages` })).json().items;
    expect(items.find((m: { id: string }) => m.id === "ch-late")).toMatchObject({ body: "failed", isDeleted: false });
    expect(items.find((m: { id: string }) => m.id === failed.id)).toMatchObject({ isDeleted: true });
  });

  it("replaces and removes the owner's reaction and stars locally", async () => {
    const url = `/api/v1/conversations/${conversationId}/messages/hello`;
    await owner.inject({ method: "PUT", url: `${url}/reaction`, payload: { emoji: "👍" } });
    const replaced = await owner.inject({ method: "PUT", url: `${url}/reaction`, payload: { emoji: "🎉" } });
    expect(replaced.json().reactions).toEqual([{ emoji: "🎉", fromMe: true, authorId: null }]);
    const removed = await owner.inject({ method: "PUT", url: `${url}/reaction`, payload: { emoji: "" } });
    expect(removed.json().reactions).toEqual([]);
    expect(calls).toEqual(["react:hello:👍", "react:hello:🎉", "react:hello:"]);
    const starred = await owner.inject({ method: "PUT", url: `${url}/star`, payload: { starred: true } });
    expect(starred.json().isStarred).toBe(true);
  });
});

describe("conversation state", () => {
  it("blocks only when the channel agrees; archives and mutes locally", async () => {
    const url = `/api/v1/conversations/${conversationId}`;
    behaviour.refuse = true;
    const refused = await owner.inject({ method: "PATCH", url, payload: { blocked: true } });
    expect(refused.statusCode).toBe(502);
    expect((await owner.inject({ url })).json().blockedAt).toBeNull();
    behaviour.refuse = false;
    const res = await owner.inject({ method: "PATCH", url, payload: { blocked: true, archived: true, mutedUntil: "2030-01-01T00:00:00Z" } });
    expect(res.json()).toMatchObject({ mutedUntil: "2030-01-01T00:00:00.000Z" });
    expect(res.json().blockedAt).not.toBeNull();
    expect(res.json().archivedAt).not.toBeNull();
    expect((await owner.inject({ url: "/api/v1/conversations" })).json().items).toEqual([]);
    expect((await owner.inject({ url: "/api/v1/conversations?archived=true" })).json().items).toHaveLength(1);
  });

  it("does not block when the channel's driver is not loaded", async () => {
    const gone = await insertConnection(ctx.db, "not-installed");
    const { conversationId: other } = await receiveMessage(ctx.db, gone, inboundText());
    const res = await owner.inject({ method: "PATCH", url: `/api/v1/conversations/${other}`, payload: { blocked: true } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("CHANNEL_UNAVAILABLE");
    expect((await owner.inject({ url: `/api/v1/conversations/${other}` })).json().blockedAt).toBeNull();
  });
});

describe("lists", () => {
  it("pages conversations newest first with a cursor that keeps microseconds", async () => {
    // Created in one statement: the same created_at down to the microsecond, ordered by id.
    const extra = await Promise.all(Array.from({ length: 4 }, (_, i) => receiveMessage(ctx.db, connectionId, inboundText({ chat: { externalId: `p${i}@test` } }))));
    await ctx.db.update(conversations).set({ lastMessageAt: null, createdAt: sql`date_trunc('second', now()) - interval '1 hour' + interval '123457 microseconds'` });
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res: { json(): { items: Array<{ id: string }>; nextCursor: string | null } } = await owner.inject({
        url: `/api/v1/conversations?limit=2${cursor ? `&cursor=${cursor}` : ""}`,
      });
      const page = res.json();
      seen.push(...page.items.map((c) => c.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(5);
    expect(new Set(seen)).toEqual(new Set([conversationId, ...extra.map((e) => e.conversationId)]));
    expect(seen).toEqual([...seen].sort().reverse());
    expect((await owner.inject({ url: "/api/v1/conversations?cursor=garbage" })).statusCode).toBe(400);
  });

  it("finds conversations by name and phone digits", async () => {
    expect((await owner.inject({ url: "/api/v1/conversations?q=exemplo" })).json().items).toHaveLength(1);
    expect((await owner.inject({ url: "/api/v1/conversations?q=99000" })).json().items).toHaveLength(1);
    await receiveMessage(ctx.db, connectionId, inboundText({ chat: { externalId: "other@test", displayName: "Bruno", phone: "+55 21 98888-0000" } }));
    expect((await owner.inject({ url: "/api/v1/conversations?q=98888" })).json().items).toHaveLength(1);
    expect((await owner.inject({ url: "/api/v1/conversations?q=Joao" })).json().items).toHaveLength(0);
  });

  it("pages messages before a message, around one, and searches without accents", async () => {
    const base = Date.now() - 50_000;
    for (let i = 0; i < 10; i++) {
      await receiveMessage(ctx.db, connectionId, inboundText({ id: `m${i}`, body: i === 3 ? "Reunião de ação" : `texto ${i}`, sentAt: new Date(base + i * 1000) }));
    }
    const list = (query: string) => owner.inject({ url: `/api/v1/conversations/${conversationId}/messages?${query}` }).then((r) => r.json());
    const latest = await list("limit=4");
    expect(latest.items.map((m: { id: string }) => m.id)).toEqual(["m9", "m8", "m7", "m6"]);
    expect(latest.hasOlder).toBe(true);
    const older = await list("limit=4&before=m6");
    expect(older.items.map((m: { id: string }) => m.id)).toEqual(["m5", "m4", "m3", "m2"]);
    const around = await list("limit=4&around=m3");
    expect(around).toMatchObject({ hasOlder: true, hasNewer: true });
    expect(around.items.map((m: { id: string }) => m.id)).toEqual(["m5", "m4", "m3", "m2"]);
    expect((await list("q=ACAO")).items.map((m: { id: string }) => m.id)).toEqual(["m3"]);
    expect((await owner.inject({ url: `/api/v1/conversations/${conversationId}/messages?q=ac` })).statusCode).toBe(400);
    expect((await owner.inject({ url: `/api/v1/conversations/${conversationId}/messages?before=missing` })).statusCode).toBe(404);

    const all = await owner.inject({ url: "/api/v1/conversations/search?q=reuniao" });
    expect(all.json()).toMatchObject({ hasMore: false, items: [{ conversation: { id: conversationId }, message: { id: "m3" } }] });
  });
});

describe("starting a conversation", () => {
  it("finds or creates the conversation for an address or a person's phone", async () => {
    const start = (payload: object) => owner.inject({ method: "POST", url: "/api/v1/conversations/start", payload });
    const typed = await start({ connectionId, address: "+55 21 97777-0000" });
    expect(typed.statusCode).toBe(200);
    expect(typed.json().identity).toMatchObject({ externalId: "5521977770000", phone: "5521977770000" });
    expect((await start({ connectionId, address: "+55 (21) 97777-0000" })).json().id).toBe(typed.json().id);

    const person = await owner.inject({
      method: "POST",
      url: "/api/v1/people",
      payload: { firstName: "Bruno", contactPoints: [{ kind: "phone", value: "+55 21 96666-0000" }] },
    });
    const forPerson = await start({ connectionId, personId: person.json().id });
    expect(forPerson.json().person).toEqual({ id: person.json().id, displayName: "Bruno" });
    expect((await start({ connectionId })).statusCode).toBe(400);
  });
});

describe("demo channel", () => {
  it("connects at once and echoes a text from its fixed identity", async () => {
    const created = await owner.inject({ method: "POST", url: "/api/v1/connections", payload: { channel: "demo", name: "Demo" } });
    const demo = created.json().id;
    const started = await owner.inject({ method: "POST", url: `/api/v1/connections/${demo}/start` });
    expect(started.json()).toMatchObject({ status: "connected", enabled: true });
    const conv = await owner.inject({ method: "POST", url: "/api/v1/conversations/start", payload: { connectionId: demo, address: DEMO_ECHO.externalId } });
    const sent = await owner.inject({ method: "POST", url: `/api/v1/conversations/${conv.json().id}/messages`, payload: { clientId: "demo-1", body: "ping" } });
    expect(sent.json().ack).toBe(2);
    await vi.waitFor(async () => {
      const list = await owner.inject({ url: `/api/v1/conversations/${conv.json().id}/messages` });
      expect(list.json().items.map((m: { fromMe: boolean; body: string }) => [m.fromMe, m.body])).toEqual([
        [false, "ping"],
        [true, "ping"],
      ]);
    });
  });
});
