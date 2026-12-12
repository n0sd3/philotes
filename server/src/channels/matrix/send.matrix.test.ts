// Sending through the app's routes to a real homeserver (tools/check.sh test-matrix): the fake ghost reads what we
// sent with its own client. Without TEST_MATRIX_URL this file fails on purpose.
import { and, eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { registerDriver } from "../registry.js";
import { mediaFiles, messages } from "../../db/schema.js";
import * as inbound from "../../modules/conversations/inbound.js";
import { multipartBody } from "../../test/conversations.js";
import { type Inject, TEST_APP_OPTIONS, useTestApp } from "../../test/helpers.js";
import { bridgeLoggedIn, matrixConfig, matrixEnv, type MatrixTestUser, randomDigits, registerGhost, type StubBridge, stubBridge, useFastLimits, waitFor } from "../../test/matrix.js";
import { userIdOf } from "./http.js";
import { createMatrixDrivers } from "./index.js";

matrixEnv();
const ctx = useTestApp();
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
let bridge: StubBridge;
let owner: { inject: Inject };
let connectionId: string;
let userId: string;
let ghost: MatrixTestUser & { suffix: string };
let room: string;
let conversationId: string;

beforeAll(useFastLimits);
beforeEach(async () => {
  bridge = await stubBridge();
  bridgeLoggedIn(bridge, randomDigits());
  // Registered after the app's own (unconfigured) drivers, so the runtime uses these.
  for (const driver of createMatrixDrivers({ matrix: matrixConfig(bridge.url), secretKey: TEST_APP_OPTIONS.secretKey })) registerDriver(driver);
  owner = await ctx.signUpOwner();
  const created = await owner.inject({ method: "POST", url: "/api/v1/connections", payload: { channel: "telegram", name: "Telegram" } });
  connectionId = created.json().id;
  expect((await owner.inject({ method: "POST", url: `/api/v1/connections/${connectionId}/start` })).json().status).toBe("connected");
  userId = userIdOf(connectionId, matrixEnv().serverName);
  ghost = await registerGhost("telegram");
  room = await ghost.createRoom([userId]);
});
afterEach(async () => {
  await owner.inject({ method: "POST", url: `/api/v1/connections/${connectionId}/stop` });
  await bridge.close();
});

/** The ghost writes first, so the conversation exists. */
async function contactSays(body: string): Promise<string> {
  const eventId = await ghost.text(room, body);
  await waitFor(async () => (await ctx.db.select().from(messages).where(eq(messages.id, eventId))).length === 1, 15_000, "inbound");
  conversationId = (await inbound.conversationOfChat(ctx.db, connectionId, ghost.userId))!;
  return eventId;
}

const url = (path = "") => `/api/v1/conversations/${conversationId}${path}`;
const ours = () => ctx.db.select().from(messages).where(and(eq(messages.conversationId, conversationId), eq(messages.fromMe, true)));
/** Receipts by our user that the ghost was sent since `since`. */
const receiptsFromUs = async (since: string) => {
  const sync = await ghost.sync(since);
  const events = sync.rooms?.join?.[room]?.ephemeral?.events ?? [];
  const read: string[] = [];
  for (const e of events.filter((x) => x.type === "m.receipt")) {
    for (const [eventId, types] of Object.entries(e.content)) if ((types as Record<string, Record<string, unknown>>)["m.read"]?.[userId]) read.push(eventId);
  }
  return read;
};
const ghostSees = async (eventId: string) => (await ghost.messages(room, 100)).find((e) => e.event_id === eventId);

describe("sending through Matrix", () => {
  it("text with a reply reaches the ghost; the echo adopts our row; receipts only on the owner's action (traps 12, 23)", async () => {
    const since = (await ghost.sync()).next_batch;
    const incoming = await contactSays("how are you?");
    expect(await receiptsFromUs(since)).toEqual([]);
    expect((await owner.inject({ method: "POST", url: url("/read") })).statusCode).toBeLessThan(300);
    expect(await receiptsFromUs(since)).toEqual([]);

    const sent = await owner.inject({ method: "POST", url: url("/messages"), payload: { clientId: "c-reply-1", body: "*fine*, thanks", quotedId: incoming } });
    expect(sent.statusCode).toBe(201);
    const rows = await waitFor(async () => {
      const found = await ours();
      return found.length === 1 && found[0]!.id.startsWith("$") ? found : null;
    }, 15_000, "adopted");
    const eventId = rows[0]!.id;
    expect(await ghostSees(eventId)).toMatchObject({
      sender: userId,
      content: {
        body: "*fine*, thanks",
        formatted_body: "<strong>fine</strong>, thanks",
        "m.relates_to": { "m.in_reply_to": { event_id: incoming } },
      },
    });
    expect(await receiptsFromUs(since)).toEqual([incoming]);
    // Let the echo arrive: still one row.
    await ghost.text(room, "marker");
    await waitFor(async () => (await ctx.db.select().from(messages).where(eq(messages.body, "marker"))).length === 1, 15_000, "marker");
    expect(await ours()).toHaveLength(1);

    // A reply from the contact quotes our adopted event id.
    const theirReply = await ghost.send(room, { msgtype: "m.text", body: "> <us> fine\n\ngood to hear", "m.relates_to": { "m.in_reply_to": { event_id: eventId } } });
    const reply = await waitFor(async () => (await ctx.db.select().from(messages).where(eq(messages.id, theirReply)))[0], 15_000, "their reply");
    expect(reply).toMatchObject({ quotedId: eventId, body: "good to hear" });

    // The contact reads our message: it moves to read.
    await ghost.api("POST", `/_matrix/client/v3/rooms/${encodeURIComponent(room)}/receipt/m.read/${encodeURIComponent(eventId)}`, {});
    await waitFor(async () => (await ours())[0]!.ack === 4, 15_000, "read ack");
  });

  it("reactions both ways; changing and removing ours redacts the previous one; our echo is not stored again (trap 16)", async () => {
    const incoming = await contactSays("react to this");
    const react = (emoji: string) => owner.inject({ method: "PUT", url: url(`/messages/${encodeURIComponent(incoming)}/reaction`), payload: { emoji } });
    const annotationsFromUs = async () => {
      const { chunk } = await ghost.api<{ chunk: Array<{ sender: string; content: { "m.relates_to": { key: string } } }> }>(
        "GET",
        `/_matrix/client/v1/rooms/${encodeURIComponent(room)}/relations/${encodeURIComponent(incoming)}/m.annotation`,
      );
      return chunk.filter((e) => e.sender === userId).map((e) => e.content["m.relates_to"].key);
    };
    expect((await react("👍")).statusCode).toBe(200);
    expect(await annotationsFromUs()).toEqual(["👍"]);
    await react("❤️");
    expect(await annotationsFromUs()).toEqual(["❤️"]);
    await ghost.text(room, "marker");
    await waitFor(async () => (await ctx.db.select().from(messages).where(eq(messages.body, "marker"))).length === 1, 15_000, "marker");
    const ourReactions = (await ours()).filter((m) => m.kind === "reaction");
    expect(ourReactions.map((m) => m.body)).toEqual(["❤️"]);
    await react("");
    expect(await annotationsFromUs()).toEqual([]);

    const ourText = await owner.inject({ method: "POST", url: url("/messages"), payload: { clientId: "c-react-target", body: "react to mine" } });
    const target = await waitFor(async () => (await ours()).find((m) => m.clientId === "c-react-target" && m.id.startsWith("$"))?.id, 15_000, "our text");
    void ourText;
    const theirs = await ghost.send(room, { "m.relates_to": { rel_type: "m.annotation", event_id: target, key: "😀" } }, "m.reaction");
    await waitFor(async () => (await ctx.db.select().from(messages).where(and(eq(messages.kind, "reaction"), eq(messages.fromMe, false)))).length === 1, 15_000, "their reaction");
    await ghost.redact(room, theirs);
    await waitFor(async () => (await ctx.db.select().from(messages).where(and(eq(messages.kind, "reaction"), eq(messages.fromMe, false)))).length === 0, 15_000, "reaction removed");
  });

  it("our edits and deletes reach the ghost", async () => {
    await contactSays("hi");
    await owner.inject({ method: "POST", url: url("/messages"), payload: { clientId: "c-edit", body: "draft" } });
    const eventId = await waitFor(async () => (await ours()).find((m) => m.id.startsWith("$"))?.id, 15_000, "sent");
    const edited = await owner.inject({ method: "PATCH", url: url(`/messages/${encodeURIComponent(eventId)}`), payload: { body: "final _text_" } });
    expect(edited.statusCode).toBe(200);
    const edit = await waitFor(async () => (await ghost.messages(room)).find((e) => (e.content["m.relates_to"] as { rel_type?: string } | undefined)?.rel_type === "m.replace"), 10_000, "edit");
    expect(edit.content).toMatchObject({ "m.new_content": { body: "final _text_", formatted_body: "final <em>text</em>" }, "m.relates_to": { event_id: eventId } });
    expect((await owner.inject({ method: "DELETE", url: url(`/messages/${encodeURIComponent(eventId)}`) })).statusCode).toBe(204);
    const redacted = await ghostSees(eventId);
    expect(redacted?.content).toEqual({});
  });

  it("media both ways, with the caption as its own message (trap 23)", async () => {
    await contactSays("send me a picture");
    const mxc = await ghost.upload(PNG, "image/png", "dot.png");
    const theirs = await ghost.send(room, { msgtype: "m.image", body: "dot.png", url: mxc, info: { mimetype: "image/png", size: PNG.length } });
    const stored = await waitFor(async () => (await ctx.db.select().from(messages).where(eq(messages.id, theirs)))[0], 15_000, "their image");
    expect(stored).toMatchObject({ kind: "image", body: null });
    const [file] = await ctx.db.select().from(mediaFiles).where(eq(mediaFiles.id, stored.mediaId!));
    expect(file).toMatchObject({ mime: "image/png", size: PNG.length });

    const { payload, headers } = multipartBody({ clientId: "c-media", caption: "look" }, { name: "photo.png", type: "image/png", content: PNG });
    const sent = await owner.inject({ method: "POST", url: url("/messages/media"), payload, headers });
    expect(sent.statusCode).toBe(201);
    const eventId = await waitFor(async () => (await ours()).find((m) => m.id.startsWith("$"))?.id, 15_000, "sent media");
    const event = (await ghostSees(eventId))!;
    expect(event.content).toMatchObject({ msgtype: "m.image", body: "photo.png", info: { mimetype: "image/png" } });
    expect(Buffer.compare(await ghost.download(event.content.url as string), PNG)).toBe(0);
    const caption = (await ghost.messages(room)).find((e) => e.sender === userId && e.content.body === "look");
    expect(caption).toBeDefined();
    await ghost.text(room, "marker");
    await waitFor(async () => (await ctx.db.select().from(messages).where(eq(messages.body, "marker"))).length === 1, 15_000, "marker");
    expect((await ours()).map((m) => [m.kind, m.body])).toEqual([["image", "look"]]);
  });
});
