// The session against a fake socket and the real server host on PostgreSQL. Every phone, name and text is synthetic.
import { ChannelRejectedError, type SendTarget } from "@philotes/server/channels";
import type { WAMessage } from "libzapitu-rf";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useTestApp } from "../../../server/src/test/helpers.js";
import { toJson } from "./authState.js";
import wa from "./wa.js";
import { LID, PHONE, PHONE_SHORT, SELF, startHarness, stopHarnesses, type Harness } from "./test/harness.js";

const ctx = useTestApp();
// Stops pending reconnect timers before the next test's app replaces this one.
afterEach(() => stopHarnesses());

const inbound = (over: Partial<WAMessage> & { key: WAMessage["key"] }): WAMessage =>
  ({ messageTimestamp: Math.floor(Date.now() / 1000), pushName: "Ana Exemplo", message: { conversation: "Olá" }, ...over }) as WAMessage;

async function rows<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  return (await ctx.pool.query(text, values)).rows as T[];
}

async function target(h: Harness, externalId: string): Promise<SendTarget> {
  const [row] = await rows<{ id: string }>(
    "select c.id from conversations c join identities i on i.id = c.identity_id where i.connection_id = $1 and i.external_id = $2",
    [h.connectionId, externalId],
  );
  return { connectionId: h.connectionId, conversationId: row!.id, chatId: externalId, isGroup: false };
}

async function opened(): Promise<Harness> {
  const h = await startHarness(ctx);
  h.sockets[0]!.open();
  await h.settle();
  return h;
}

describe("connection lifecycle", () => {
  it("connects with presence off and the code-pairing browser profile, and reports the own id", async () => {
    const h = await opened();
    const config = h.sockets[0]!.config;
    expect(config.markOnlineOnConnect).toBe(false);
    expect(config.browser).toEqual(["Windows", "Chrome", "10.0.22631"]);
    expect(config.syncFullHistory).toBe(false);
    // Only broadcast lists are skipped by the library: status updates and channels are decrypted, then dropped by the session.
    expect(config.shouldIgnoreJid!("120363000000000002@broadcast")).toBe(true);
    expect(config.shouldIgnoreJid!("status@broadcast")).toBe(false);
    expect(config.shouldIgnoreJid!("120363000000000001@newsletter")).toBe(false);
    expect(config.shouldIgnoreJid!(PHONE)).toBe(false);
    expect(await h.status()).toMatchObject({ status: "connected", self_external_id: SELF });
  });

  it("reconnects after 515 with backoff, and a replaced socket no longer touches the state", async () => {
    const h = await opened();
    h.sockets[0]!.close(515);
    await h.settle();
    expect((await h.status()).status).toBe("connecting");
    expect(h.sockets).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 2300));
    await h.settle();
    expect(h.sockets).toHaveLength(2);
    h.sockets[1]!.open();
    await h.settle();
    h.sockets[0]!.close(500);
    await h.settle();
    expect((await h.status()).status).toBe("connected");
  });

  it.each([401, 403])("logs out on %s: keys and credentials are wiped and nothing reconnects", async (code) => {
    const h = await opened();
    await h.session.keys.set({ "pre-key": { "1": { public: new Uint8Array([1]), private: new Uint8Array([2]) } } });
    h.sockets[0]!.emit("creds.update", {});
    await h.settle();
    expect((await h.status()).secret).not.toBeNull();
    const setStatus = vi.spyOn(h.host, "setStatus");
    h.sockets[0]!.close(code);
    await h.settle();
    expect(await h.status()).toMatchObject({ status: "disconnected", status_detail: "logged_out", secret: null });
    // Disabled too, so the next boot does not start it again by itself.
    expect(setStatus).toHaveBeenCalledWith("disconnected", "logged_out", { disable: true });
    expect(await rows("select 1 from wa_keys where connection_id = $1", [h.connectionId])).toHaveLength(0);
    await new Promise((resolve) => setTimeout(resolve, 2300));
    expect(h.sockets).toHaveLength(1);
  });

  it("stops on 440 keeping the credentials, and start() brings it back", async () => {
    const h = await opened();
    h.sockets[0]!.emit("creds.update", {});
    await h.settle();
    h.sockets[0]!.close(440);
    await h.settle();
    expect(await h.status()).toMatchObject({ status: "disconnected", status_detail: "replaced" });
    expect((await h.status()).secret).not.toBeNull();
    await h.session.start();
    expect(h.sockets).toHaveLength(2);
    await h.session.start();
    expect(h.sockets).toHaveLength(2);
  });

  it("shows three QR codes and stops at the fourth", async () => {
    const h = await startHarness(ctx);
    const socket = h.sockets[0]!;
    for (const qr of ["qr-1", "qr-2", "qr-3"]) socket.emit("connection.update", { qr });
    await h.settle();
    expect((await h.status()).status).toBe("pairing");
    expect(ctx.app.channels.qrOf(h.connectionId)).toBe("qr-3");
    const setStatus = vi.spyOn(h.host, "setStatus");
    socket.emit("connection.update", { qr: "qr-4" });
    await h.settle();
    expect(await h.status()).toMatchObject({ status: "disconnected", status_detail: "qr_expired" });
    expect(setStatus).toHaveBeenCalledWith("disconnected", "qr_expired", { disable: true });
    expect(socket.end).toHaveBeenCalled();
    expect(ctx.app.channels.qrOf(h.connectionId)).toBeNull();
  });

  it("asks for a pairing code on the unpaired socket, restarting it after the QR limit", async () => {
    const h = await startHarness(ctx);
    h.sockets[0]!.emit("connection.update", { qr: "qr-1" });
    await h.settle();
    await expect(h.session.requestPairingCode("+55 11 99000-0001")).resolves.toBe("ABCD1234");
    expect(h.sockets[0]!.requestPairingCode).toHaveBeenCalledWith("5511990000001");
    for (const qr of ["a", "b", "c", "d"]) h.sockets[0]!.emit("connection.update", { qr });
    await h.settle();
    expect((await h.status()).status).toBe("disconnected");

    const asked = h.session.requestPairingCode("5511990000001");
    await vi.waitFor(() => expect(h.sockets).toHaveLength(2));
    h.sockets[1]!.emit("connection.update", { qr: "qr-new" });
    await expect(asked).resolves.toBe("ABCD1234");
    await expect(h.session.requestPairingCode("123")).rejects.toBeInstanceOf(ChannelRejectedError);
  });

  it("clears partial credentials when a code pairing dies before completing", async () => {
    const h = await startHarness(ctx);
    const socket = h.sockets[0]!;
    socket.emit("connection.update", { qr: "qr-1" });
    await h.settle();
    await h.session.requestPairingCode("5511990000001");
    // What the library writes when a code is requested: creds.me before the device exists.
    socket.config.auth!.creds.me = { id: PHONE, name: "~" };
    socket.emit("creds.update", {});
    await h.settle();
    expect((await h.status()).secret).not.toBeNull();
    socket.close(408);
    await h.settle();
    expect(await h.status()).toMatchObject({ status: "connecting", secret: null });
  });

  it("drops stored partial credentials of a code pairing that never completed (restart or stop before the code was typed)", async () => {
    const h = await startHarness(ctx, { start: false });
    await h.host.saveSecret(toJson({ ...wa.initAuthCreds(), me: { id: PHONE, name: "~" } }));
    await h.session.start();
    expect(h.sockets[0]!.config.auth!.creds.me).toBeUndefined();
    expect((await h.status()).secret).toBeNull();
  });

  it("ends the socket when a logout fails because the socket is still connecting", async () => {
    const h = await startHarness(ctx);
    h.sockets[0]!.logout.mockRejectedValueOnce(new Error("Connection Closed"));
    await h.session.stop(true);
    expect(h.sockets[0]!.end).toHaveBeenCalled();
  });

  it("handles the events already received before a stop returns", async () => {
    const h = await opened();
    // A slow store: a stop that does not wait for the queue returns before the row exists.
    const original = h.host.receiveMessage.bind(h.host);
    vi.spyOn(h.host, "receiveMessage").mockImplementation(async (m) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return original(m);
    });
    h.sockets[0]!.emit("messages.upsert", { type: "notify", messages: [inbound({ key: { id: "LATE1", remoteJid: PHONE, fromMe: false } })] });
    h.sockets[0]!.emit("creds.update", {});
    await h.session.stop(false);
    expect(await rows("select id from messages")).toEqual([{ id: "LATE1" }]);
    expect((await h.status()).secret).not.toBeNull();
  });

  it("starts a socket when start follows a stop while the first start is still looking up the version", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const h = await startHarness(ctx, {
      start: false,
      deps: {
        version: async () => {
          await gate;
          return [2, 3000, 1];
        },
      },
    });
    const first = h.session.start();
    await h.session.stop(false);
    const second = h.session.start();
    release();
    await Promise.all([first, second]);
    expect(h.sockets).toHaveLength(1);
  });
});

describe("credentials and keys", () => {
  it("survives a reconnect with the in-memory credentials and saves every update in order", async () => {
    const h = await opened();
    const creds = h.sockets[0]!.config.auth!.creds;
    creds.registered = true;
    h.sockets[0]!.emit("creds.update", { registered: true });
    h.sockets[0]!.close(515);
    await h.settle();
    await new Promise((resolve) => setTimeout(resolve, 2300));
    await h.settle();
    expect(h.sockets[1]!.config.auth!.creds).toBe(creds);
    expect((await h.status()).secret).not.toBeNull();
  });

  it("clears keys left by an old pairing when there are no stored credentials, and keeps them with paired ones", async () => {
    const preKey = { "pre-key": { "1": { public: new Uint8Array([1]), private: new Uint8Array([2]) } } };
    const stale = await startHarness(ctx, { start: false });
    await stale.session.keys.set(preKey);
    await stale.session.start();
    expect(await rows("select 1 from wa_keys where connection_id = $1", [stale.connectionId])).toHaveLength(0);

    const paired = await startHarness(ctx, { start: false });
    await paired.host.saveSecret(toJson({ ...wa.initAuthCreds(), me: { id: SELF, name: "Eu" }, registered: true }));
    await paired.session.keys.set(preKey);
    await paired.session.start();
    expect(await rows("select 1 from wa_keys where connection_id = $1", [paired.connectionId])).toHaveLength(1);
    expect(paired.sockets[0]!.config.auth!.creds.me).toEqual({ id: SELF, name: "Eu" });
  });
});

describe("inbound", () => {
  it("stores a message from a LID under the phone id the envelope revealed, and replies to the LID", async () => {
    const h = await opened();
    h.sockets[0]!.emit("messages.upsert", { type: "notify", messages: [inbound({ key: { id: "IN1", remoteJid: LID, fromMe: false, sender_pn: PHONE } as WAMessage["key"] })] });
    await h.settle();
    const [identity] = await rows<{ external_id: string; phone: string; display_name: string }>("select external_id, phone, display_name from identities where connection_id = $1", [h.connectionId]);
    expect(identity).toEqual({ external_id: PHONE, phone: "5511990000001", display_name: "Ana Exemplo" });
    expect(await rows("select phone_jid from wa_lid_map where connection_id = $1 and lid = $2", [h.connectionId, LID])).toEqual([{ phone_jid: PHONE }]);
    await h.session.sendText(await target(h, PHONE), "**Oi** https://example.com");
    expect(h.sockets[0]!.sendMessage).toHaveBeenLastCalledWith(LID, { text: "*Oi* https://example.com", linkPreview: null }, undefined);
  });

  it("takes the chat's phone from the recipient field on our own messages, never our own phone", async () => {
    const h = await opened();
    h.sockets[0]!.emit("messages.upsert", {
      type: "notify",
      messages: [inbound({ key: { id: "MINE1", remoteJid: LID, fromMe: true, sender_pn: SELF, peer_recipient_pn: PHONE } as WAMessage["key"], message: { conversation: "Do celular" } })],
    });
    await h.settle();
    expect(await rows("select external_id from identities where connection_id = $1", [h.connectionId])).toEqual([{ external_id: PHONE }]);
    expect(await rows("select phone_jid from wa_lid_map where lid = $1", [LID])).toEqual([{ phone_jid: PHONE }]);
  });

  it("joins a chat started by typed number with the contact's later LID messages, and moves acks from device-suffixed LIDs", async () => {
    const h = await opened();
    const socket = h.sockets[0]!;
    socket.onWhatsApp.mockImplementation(async (jid: string) => (jid === PHONE_SHORT ? [{ jid: PHONE_SHORT, exists: true, lid: LID }] : [{ jid, exists: false }]));
    const resolved = await h.session.resolveAddress("+55 11 99000-0001");
    expect(resolved).toEqual({ externalId: PHONE_SHORT, phone: "551190000001" });
    expect(socket.onWhatsApp.mock.calls.map((c) => c[0])).toEqual([PHONE, PHONE_SHORT]);
    await h.host.upsertIdentity({ externalId: PHONE_SHORT, phone: "551190000001" });

    socket.emit("messages.upsert", { type: "notify", messages: [inbound({ key: { id: "IN2", remoteJid: `${LID.split("@")[0]}:38@lid`, fromMe: false } })] });
    await h.settle();
    expect(await rows("select external_id from identities where connection_id = $1", [h.connectionId])).toEqual([{ external_id: PHONE_SHORT }]);

    const t = await target(h, PHONE_SHORT);
    const { id } = await h.session.sendText(t, "Tudo certo");
    expect(socket.sendMessage).toHaveBeenLastCalledWith(LID, expect.anything(), undefined);
    await h.host.receiveMessage({ id, chat: { externalId: PHONE_SHORT }, fromMe: true, body: "Tudo certo", sentAt: new Date(), ack: 1 });
    socket.emit("messages.update", [{ key: { id, remoteJid: `${LID.split("@")[0]}:38@lid`, fromMe: true }, update: { status: 3 } }]);
    await h.settle();
    expect(await rows("select ack from messages where id = $1", [id])).toEqual([{ ack: 3 }]);
  });

  it("returns null for a number the server does not know", async () => {
    const h = await opened();
    await expect(h.session.resolveAddress("+55 11 99000-0002")).resolves.toBeNull();
    expect(h.sockets[0]!.onWhatsApp).toHaveBeenCalledTimes(2);
  });

  it("moves acks only forward, one receipt per message at a time", async () => {
    const h = await opened();
    const socket = h.sockets[0]!;
    socket.emit("messages.upsert", { type: "notify", messages: [inbound({ key: { id: "OUT1", remoteJid: PHONE, fromMe: true }, status: 2, message: { conversation: "Do celular" } })] });
    await h.settle();
    const spy = vi.spyOn(h.host, "updateAck");
    socket.emit("messages.update", [
      { key: { id: "OUT1", remoteJid: PHONE, fromMe: true }, update: { status: 4 } },
      { key: { id: "OUT1", remoteJid: PHONE, fromMe: true }, update: { status: 3 } },
    ]);
    socket.emit("message-receipt.update", [{ key: { id: "OUT1", remoteJid: PHONE, fromMe: true }, receipt: { userJid: PHONE, playedTimestamp: 1 } }]);
    await h.settle();
    expect(spy.mock.calls.map((c) => c[1])).toEqual([4, 5]);
    expect(await rows("select ack from messages where id = 'OUT1'")).toEqual([{ ack: 5 }]);
  });

  it("stores history sync as read and messages delivered late as unread, applies edits and revokes, ignores status updates, downloads media", async () => {
    const h = await opened();
    const socket = h.sockets[0]!;
    const old = Math.floor(Date.now() / 1000) - 3600;
    socket.emit("messages.upsert", {
      type: "append",
      messages: [
        inbound({ key: { id: "H1", remoteJid: PHONE, fromMe: false }, messageTimestamp: old, message: { conversation: "Antiga" } }),
        inbound({ key: { id: "OFF1", remoteJid: PHONE, fromMe: false }, messageTimestamp: Math.floor(Date.now() / 1000) - 30, message: { conversation: "Enquanto offline" } }),
        inbound({ key: { id: "ST1", remoteJid: "status@broadcast", fromMe: false, participant: PHONE } }),
        inbound({ key: { id: "STUB1", remoteJid: PHONE, fromMe: false }, message: undefined, messageStubType: 1 }),
      ],
    });
    socket.emit("messaging-history.set", { messages: [inbound({ key: { id: "H2", remoteJid: PHONE, fromMe: false }, messageTimestamp: old, message: { conversation: "Do histórico" } })] });
    socket.emit("messages.upsert", {
      type: "notify",
      messages: [
        inbound({ key: { id: "IMG1", remoteJid: PHONE, fromMe: false }, message: { imageMessage: { mediaKey: new Uint8Array([1]), directPath: "/x", mimetype: "image/jpeg", caption: "Foto" } } }),
        inbound({ key: { id: "E1", remoteJid: PHONE, fromMe: false }, message: { protocolMessage: { type: 14, key: { id: "H1" }, editedMessage: { conversation: "Editada" } } } }),
        inbound({ key: { id: "R1", remoteJid: PHONE, fromMe: false }, message: { protocolMessage: { type: 0, key: { id: "IMG1" } } } }),
      ],
    });
    await h.settle();
    const stored = await rows<{ id: string; ack: number; body: string | null; is_edited: boolean; is_deleted: boolean }>("select id, ack, body, is_edited, is_deleted from messages order by id");
    // An hour-old "append" is a message delivered late (the app was offline): nobody read it, so it is unread.
    expect(stored).toEqual([
      { id: "H1", ack: 3, body: "Editada", is_edited: true, is_deleted: false },
      { id: "H2", ack: 4, body: "Do histórico", is_edited: false, is_deleted: false },
      { id: "IMG1", ack: 3, body: null, is_edited: false, is_deleted: true },
      { id: "OFF1", ack: 3, body: "Enquanto offline", is_edited: false, is_deleted: false },
    ]);
    expect(await rows("select mime from media_files")).toEqual([{ mime: "image/jpeg" }]);
    socket.emit("messages.upsert", { type: "append", messages: [inbound({ key: { id: "IMG1", remoteJid: PHONE, fromMe: false }, message: { imageMessage: { mediaKey: new Uint8Array([1]), directPath: "/x" } } })] });
    await h.settle();
    expect(await rows("select count(*)::int as n from media_files")).toEqual([{ n: 1 }]);
  });

  it("passes who sent an edit or a revoke, resolved like the author of a stored message", async () => {
    const h = await opened();
    const applyDelete = vi.spyOn(h.host, "applyDelete");
    const applyEdit = vi.spyOn(h.host, "applyEdit");
    const group = "120363000000000001@g.us";
    h.sockets[0]!.emit("messages.upsert", {
      type: "notify",
      messages: [
        inbound({ key: { id: "R2", remoteJid: PHONE, fromMe: false }, message: { protocolMessage: { type: 0, key: { id: "SENT9" } } } }),
        inbound({ key: { id: "R3", remoteJid: group, fromMe: false, participant: LID, participant_pn: PHONE } as WAMessage["key"], message: { protocolMessage: { type: 0, key: { id: "G9" } } } }),
        inbound({ key: { id: "E2", remoteJid: PHONE, fromMe: true }, message: { protocolMessage: { type: 14, key: { id: "SENT9" }, editedMessage: { conversation: "Novo" } } } }),
      ],
    });
    await h.settle();
    expect(applyDelete.mock.calls.map((c) => c[0])).toEqual([
      { chatId: PHONE, id: "SENT9", by: { fromMe: false, authorExternalId: null } },
      { chatId: group, id: "G9", by: { fromMe: false, authorExternalId: PHONE } },
    ]);
    expect(applyEdit.mock.calls.map((c) => c[0])).toEqual([{ chatId: PHONE, id: "SENT9", by: { fromMe: true, authorExternalId: null } }]);
  });

  it("keeps processing a batch when one message fails", async () => {
    const h = await opened();
    const original = h.host.receiveMessage.bind(h.host);
    vi.spyOn(h.host, "receiveMessage").mockImplementation(async (m) => (m.id === "BAD" ? Promise.reject(new Error("boom")) : original(m)));
    h.sockets[0]!.emit("messages.upsert", {
      type: "notify",
      messages: [inbound({ key: { id: "BAD", remoteJid: PHONE, fromMe: false } }), inbound({ key: { id: "GOOD", remoteJid: PHONE, fromMe: false } })],
    });
    await h.settle();
    expect(await rows("select id from messages")).toEqual([{ id: "GOOD" }]);
  });

  it("stores group messages with their author and a call as a notice", async () => {
    const h = await opened();
    const group = "120363000000000001@g.us";
    h.sockets[0]!.emit("messages.upsert", {
      type: "notify",
      messages: [inbound({ key: { id: "G1", remoteJid: group, fromMe: false, participant: LID, participant_pn: PHONE } as WAMessage["key"] })],
    });
    h.sockets[0]!.emit("call", [{ id: "CALL1", chatId: PHONE, from: PHONE, status: "offer", date: new Date(), offline: false, isVideo: true }]);
    await h.settle();
    const [message] = await rows<{ author: string; chat: string; is_group: boolean }>(
      `select a.external_id as author, i.external_id as chat, i.is_group from messages m join conversations c on c.id = m.conversation_id
       join identities i on i.id = c.identity_id join identities a on a.id = m.author_identity_id where m.id = 'G1'`,
    );
    expect(message).toEqual({ author: PHONE, chat: group, is_group: true });
    expect(await rows("select display_name from identities where external_id = $1", [group])).toEqual([{ display_name: "Grupo Exemplo" }]);
    expect(await rows("select kind, body, raw from messages where id = 'call-CALL1'")).toEqual([{ kind: "system", body: null, raw: { subtype: "call", video: true } }]);
    expect(h.sockets[0]!.groupMetadata).toHaveBeenCalledTimes(1);
  });
});

describe("outbound", () => {
  it("answers getMessage from recent sends, from stored messages and by rebuilding a sent text", async () => {
    const h = await opened();
    const socket = h.sockets[0]!;
    socket.emit("messages.upsert", { type: "notify", messages: [inbound({ key: { id: "PHONE1", remoteJid: PHONE, fromMe: true }, message: { conversation: "Do celular" } })] });
    await h.settle();
    const t = await target(h, PHONE);
    const { id, raw } = await h.session.sendText(t, "Recente");
    expect(await h.session.getMessage({ id })).toEqual({ conversation: "Recente" });
    // Returned to the server, which stores it: resends stay answerable once the cache has expired.
    expect(raw).toMatchObject({ key: { id }, message: { conversation: "Recente" } });
    expect((await h.session.getMessage({ id: "PHONE1" }))?.conversation).toBe("Do celular");
    await h.host.receiveMessage({ id: "OWN1", chat: { externalId: PHONE }, fromMe: true, body: "**Sem raw**", sentAt: new Date() });
    expect(await h.session.getMessage({ id: "OWN1" })).toEqual({ conversation: "*Sem raw*" });
    expect(await h.session.getMessage({ id: "NOPE" })).toBeUndefined();
  });

  it("quotes, reacts, edits, deletes and marks read with the stored keys", async () => {
    const h = await opened();
    const socket = h.sockets[0]!;
    socket.emit("messages.upsert", { type: "notify", messages: [inbound({ key: { id: "Q1", remoteJid: PHONE, fromMe: false } })] });
    await h.settle();
    const t = await target(h, PHONE);
    await h.session.sendText(t, "Resposta", "Q1");
    expect(socket.sendMessage.mock.lastCall![2]).toMatchObject({ quoted: { key: { id: "Q1", fromMe: false }, message: { conversation: "Olá" } } });
    await h.session.sendReaction(t, "Q1", "❤️");
    expect(socket.sendMessage.mock.lastCall![1]).toEqual({ react: { text: "❤️", key: expect.objectContaining({ id: "Q1" }) } });
    await h.session.editMessage(t, "SENT1", "**Novo**");
    expect(socket.sendMessage.mock.lastCall![1]).toEqual({ text: "*Novo*", edit: { remoteJid: PHONE, fromMe: true, id: "SENT1" }, linkPreview: null });
    await h.session.deleteMessage(t, "SENT1");
    expect(socket.sendMessage.mock.lastCall![1]).toEqual({ delete: { remoteJid: PHONE, fromMe: true, id: "SENT1" } });
    await h.session.markRead(t, ["Q1"]);
    expect(socket.readMessages).toHaveBeenCalledWith([expect.objectContaining({ id: "Q1", fromMe: false })]);
    await h.session.sendTyping(t, "paused");
    expect(socket.sendPresenceUpdate.mock.calls).toEqual([["paused", PHONE], ["unavailable"]]);
  });

  it("sends media by path: video with dimensions, audio as a document without ffmpeg", async () => {
    const h = await opened();
    const socket = h.sockets[0]!;
    const t = { connectionId: h.connectionId, conversationId: "00000000-0000-7000-8000-000000000000", chatId: PHONE, isGroup: false };
    await h.session.sendMedia(t, { path: "/data/media/x/v.mp4", mime: "video/mp4", name: "v.mp4", size: 10, kind: "video" }, "Olha");
    expect(socket.sendMessage.mock.lastCall![1]).toEqual({ video: { url: "/data/media/x/v.mp4" }, caption: "Olha", mimetype: "video/mp4", width: 720, height: 1280, seconds: 4 });
    await h.session.sendMedia(t, { path: "/data/media/x/a.webm", mime: "audio/webm", name: "a.webm", size: 10, kind: "audio" });
    expect(socket.sendMessage.mock.lastCall![1]).toEqual({ document: { url: "/data/media/x/a.webm" }, mimetype: "audio/webm", fileName: "a.webm", caption: undefined });
  });

  it("sends JPEG and PNG as images, a GIF as a looping mp4, other images as JPEG, and the original as a document without ffmpeg", async () => {
    const h = await opened();
    const socket = h.sockets[0]!;
    const t = { connectionId: h.connectionId, conversationId: "00000000-0000-7000-8000-000000000000", chatId: PHONE, isGroup: false };
    const file = (name: string, mime: string) => ({ path: `/data/media/x/${name}`, mime, name, size: 10, kind: "image" as const });
    const last = () => socket.sendMessage.mock.lastCall![1];
    await h.session.sendMedia(t, file("p.png", "image/png"), "Foto");
    expect(last()).toEqual({ image: { url: "/data/media/x/p.png" }, caption: "Foto", mimetype: "image/png" });
    await h.session.sendMedia(t, file("a.gif", "image/gif"));
    expect(last()).toEqual({ document: { url: "/data/media/x/a.gif" }, mimetype: "image/gif", fileName: "a.gif", caption: undefined });
    await h.session.sendMedia(t, file("i.heic", "image/heic"));
    expect(last()).toEqual({ document: { url: "/data/media/x/i.heic" }, mimetype: "image/heic", fileName: "i.heic", caption: undefined });

    // With ffmpeg: the converted temporary files are sent, then removed.
    const dir = mkdtempSync(join(tmpdir(), "ph-wa-test-"));
    const mp4 = join(dir, "a.mp4");
    const jpg = join(dir, "i.jpg");
    writeFileSync(mp4, "fake");
    writeFileSync(jpg, "fake");
    vi.mocked(h.tools.gifToVideo).mockResolvedValueOnce(mp4);
    vi.mocked(h.tools.toJpeg).mockResolvedValueOnce(jpg);
    await h.session.sendMedia(t, file("a.gif", "image/gif"));
    expect(last()).toEqual({ video: { url: mp4 }, caption: undefined, mimetype: "video/mp4", gifPlayback: true, width: 720, height: 1280, seconds: 4 });
    await h.session.sendMedia(t, file("i.heic", "image/heic"), "Foto");
    expect(last()).toEqual({ image: { url: jpg }, caption: "Foto", mimetype: "image/jpeg" });
    expect([existsSync(mp4), existsSync(jpg)]).toEqual([false, false]);
  });

  it("reports a send refused before leaving as rejected, and any other failure as uncertain", async () => {
    const h = await opened();
    const socket = h.sockets[0]!;
    socket.sendMessage.mockRejectedValue(Object.assign(new Error("bad-request"), { phPreStanza: true }));
    const t = { connectionId: h.connectionId, conversationId: "00000000-0000-7000-8000-000000000000", chatId: PHONE, isGroup: false };
    await expect(h.session.sendText(t, "Oi")).rejects.toBeInstanceOf(ChannelRejectedError);
    socket.sendMessage.mockRejectedValue(new Error("timed out"));
    await expect(h.session.sendText(t, "Oi")).rejects.not.toBeInstanceOf(ChannelRejectedError);
  });

  it("refuses to send while disconnected", async () => {
    const h = await startHarness(ctx);
    const t = { connectionId: h.connectionId, conversationId: "00000000-0000-7000-8000-000000000000", chatId: PHONE, isGroup: false };
    await expect(h.session.sendText(t, "Oi")).rejects.toBeInstanceOf(ChannelRejectedError);
  });

  it("blocks with the LID plus the phone id, unblocks with the LID only", async () => {
    const h = await opened();
    const socket = h.sockets[0]!;
    await h.session.lids.record(LID, PHONE);
    const t = { connectionId: h.connectionId, conversationId: "00000000-0000-7000-8000-000000000000", chatId: PHONE, isGroup: false };
    await h.session.setBlocked(t, true);
    expect(socket.query.mock.lastCall![0]).toMatchObject({ content: [{ tag: "item", attrs: { action: "block", jid: LID, pn_jid: PHONE } }] });
    await h.session.setBlocked(t, false);
    expect(socket.query.mock.lastCall![0]).toMatchObject({ content: [{ tag: "item", attrs: { action: "unblock", jid: LID } }] });
  });
});
