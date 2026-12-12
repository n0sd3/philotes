// The whole owner flow on the built-in demo channel, through the HTTP API only.
import type { AppEvent } from "@philotes/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEMO_ECHO } from "../../channels/demo.js";
import { subscribe } from "../../lib/events.js";
import { multipartBody } from "../../test/conversations.js";
import { type Inject, useTestApp } from "../../test/helpers.js";

const ctx = useTestApp();
let owner: { inject: Inject };
const events: AppEvent[] = [];
let unsubscribe: () => void;

beforeEach(async () => {
  owner = await ctx.signUpOwner();
  events.length = 0;
  unsubscribe = subscribe((event) => events.push(event));
});
afterEach(() => unsubscribe());

describe("conversation flow on the demo channel", () => {
  it("connects, starts, sends, receives the echo, reads, reacts, edits, deletes, archives and links", async () => {
    const created = await owner.inject({ method: "POST", url: "/api/v1/connections", payload: { channel: "demo", name: "Demo" } });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ status: "disconnected", enabled: false, hasSecret: false });
    const connectionId: string = created.json().id;
    expect((await owner.inject({ method: "POST", url: `/api/v1/connections/${connectionId}/start` })).json()).toMatchObject({ status: "connected" });
    expect(events).toContainEqual({ type: "connection", id: connectionId });

    // A person's phone opens a conversation already linked to them.
    const person = (
      await owner.inject({ method: "POST", url: "/api/v1/people", payload: { firstName: "Ana", lastName: "Exemplo", contactPoints: [{ kind: "phone", value: "+55 11 90000-0001" }] } })
    ).json();
    const start = (payload: object) => owner.inject({ method: "POST", url: "/api/v1/conversations/start", payload });
    const withPerson = await start({ connectionId, personId: person.id });
    expect(withPerson.json().person).toEqual({ id: person.id, displayName: "Ana Exemplo" });

    // The echo comes from the fixed identity, so the flow runs in that conversation.
    const conversation = (await start({ connectionId, address: DEMO_ECHO.externalId })).json();
    const base = `/api/v1/conversations/${conversation.id}`;
    const list = async () => (await owner.inject({ url: `${base}/messages` })).json().items as Array<Record<string, unknown>>;

    const sent = await owner.inject({ method: "POST", url: `${base}/messages`, payload: { clientId: "flow-1", body: "Olá *mundo*" } });
    expect(sent.statusCode).toBe(201);
    expect(sent.json()).toMatchObject({ fromMe: true, ack: 2, clientId: "flow-1" });
    const sentId: string = sent.json().id;
    let echoId = "";
    await vi.waitFor(async () => {
      const [echo] = await list();
      expect(echo).toMatchObject({ fromMe: false, body: "Olá *mundo*" });
      echoId = echo!.id as string;
    });
    expect(events).toContainEqual({ type: "message", conversationId: conversation.id, id: echoId });

    // Unread, then read.
    expect((await owner.inject({ url: base })).json().unreadCount).toBe(1);
    expect((await owner.inject({ url: "/api/v1/conversations/unread" })).json().items).toEqual([{ id: conversation.id, unreadCount: 1 }]);
    const read = await owner.inject({ method: "POST", url: `${base}/read` });
    expect(read.json()).toMatchObject({ id: conversation.id, unreadCount: 0 });
    expect((await owner.inject({ url: "/api/v1/conversations/unread" })).json().items).toEqual([]);

    // Media goes out and is served back.
    const file = multipartBody({ clientId: "flow-media", caption: "foto" }, { name: "foto.png", type: "image/png", content: Buffer.from("png-bytes") });
    const media = await owner.inject({ method: "POST", url: `${base}/messages/media`, payload: file.payload, headers: file.headers });
    expect(media.statusCode).toBe(201);
    expect(media.json()).toMatchObject({ kind: "image", body: "foto", media: { mime: "image/png", state: "ready" } });
    expect((await owner.inject({ url: `/api/v1/media/${media.json().media.id}` })).body).toBe("png-bytes");

    // React to the echo, edit and delete our own text.
    const reacted = await owner.inject({ method: "PUT", url: `${base}/messages/${echoId}/reaction`, payload: { emoji: "👍" } });
    expect(reacted.json().reactions).toEqual([{ emoji: "👍", fromMe: true, authorId: null }]);
    const edited = await owner.inject({ method: "PATCH", url: `${base}/messages/${encodeURIComponent(sentId)}`, payload: { body: "Olá de novo" } });
    expect(edited.json()).toMatchObject({ body: "Olá de novo", isEdited: true, edits: [{ body: "Olá *mundo*" }] });
    expect((await owner.inject({ method: "DELETE", url: `${base}/messages/${encodeURIComponent(sentId)}` })).statusCode).toBe(204);
    expect((await list()).find((m) => m.id === sentId)).toMatchObject({ isDeleted: true, body: null });
    // The reaction is not a message of its own and the preview is the latest real message.
    expect((await list()).map((m) => m.kind)).not.toContain("reaction");
    expect((await owner.inject({ url: base })).json().lastMessage).toMatchObject({ kind: "image" });

    // Archive hides it from the main list; linking a person shows it on that person's list, archived or not.
    await owner.inject({ method: "PATCH", url: base, payload: { archived: true } });
    expect((await owner.inject({ url: "/api/v1/conversations" })).json().items.map((c: { id: string }) => c.id)).not.toContain(conversation.id);
    expect((await owner.inject({ url: "/api/v1/conversations?archived=true" })).json().items.map((c: { id: string }) => c.id)).toEqual([conversation.id]);
    const linked = await owner.inject({ method: "PUT", url: `${base}/person`, payload: { personId: person.id } });
    expect(linked.json().person).toEqual({ id: person.id, displayName: "Ana Exemplo" });
    const ofPerson = (await owner.inject({ url: `/api/v1/conversations?personId=${person.id}` })).json().items.map((c: { id: string }) => c.id);
    expect(ofPerson.sort()).toEqual([conversation.id, withPerson.json().id].sort());
    expect(events).toContainEqual({ type: "conversation", id: conversation.id });
    const unlinked = await owner.inject({ method: "DELETE", url: `${base}/person` });
    expect(unlinked.json().person).toBeNull();
  });
});
