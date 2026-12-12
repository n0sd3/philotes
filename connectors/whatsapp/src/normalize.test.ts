// Normalization table: one hand-written fixture per message shape the server sends (synthetic content only).
import type { proto } from "libzapitu-rf";
import { describe, expect, it } from "vitest";
import { normalize, rawOf, sentAtOf } from "./normalize.js";

const key = new Uint8Array([1, 2, 3]);
const media = { mediaKey: key, directPath: "/v/t62/x", url: "https://mmg.whatsapp.net/v/t62/x" };
const quoted = { contextInfo: { stanzaId: "QUOTED1", isForwarded: true } };

const table: Array<[string, proto.IMessage, Record<string, unknown>]> = [
  ["plain text", { conversation: "Oi, Ana" }, { type: "message", kind: "text", body: "Oi, Ana", quotedId: null, media: null }],
  ["extended text with a reply", { extendedTextMessage: { text: "Combinado", ...quoted } }, { kind: "text", body: "Combinado", quotedId: "QUOTED1", isForwarded: true }],
  ["image with caption", { imageMessage: { ...media, mimetype: "image/png", caption: "Foto", width: 640, height: 480 } }, { kind: "image", body: "Foto", media: { type: "image", mime: "image/png", width: 640, height: 480, durationMs: null, name: null, content: media } }],
  ["video", { videoMessage: { ...media, seconds: 12 } }, { kind: "video", body: null, media: expect.objectContaining({ type: "video", mime: "video/mp4", durationMs: 12000 }) }],
  ["gif (video with gifPlayback)", { videoMessage: { ...media, gifPlayback: true, mimetype: "video/mp4" } }, { kind: "video" }],
  ["round video note", { ptvMessage: { ...media } }, { kind: "video", media: expect.objectContaining({ type: "video" }) }],
  ["voice note", { audioMessage: { ...media, ptt: true, mimetype: "audio/ogg; codecs=opus", seconds: 3 } }, { kind: "audio", body: null, media: expect.objectContaining({ type: "audio", durationMs: 3000 }) }],
  ["document", { documentMessage: { ...media, mimetype: "application/pdf", fileName: "contrato.pdf" } }, { kind: "document", media: expect.objectContaining({ type: "document", name: "contrato.pdf" }) }],
  ["document with caption wrapper", { documentWithCaptionMessage: { message: { documentMessage: { ...media, caption: "Segue", fileName: "a.pdf" } } } }, { kind: "document", body: "Segue" }],
  ["sticker", { stickerMessage: { ...media } }, { kind: "sticker", media: expect.objectContaining({ type: "sticker", mime: "image/webp" }) }],
  ["location", { locationMessage: { degreesLatitude: -23.5, degreesLongitude: -46.6, name: "Praça Exemplo", address: "Rua Exemplo, 1" } }, { kind: "location", body: "Praça Exemplo\nRua Exemplo, 1\n-23.5, -46.6" }],
  ["live location", { liveLocationMessage: { degreesLatitude: 1.5, degreesLongitude: 2.5 } }, { kind: "location", body: "1.5, 2.5" }],
  ["contact card", { contactMessage: { displayName: "Bia Exemplo", vcard: "BEGIN:VCARD\nFN:Bia Exemplo\nEND:VCARD" } }, { kind: "contact", body: "BEGIN:VCARD\nFN:Bia Exemplo\nEND:VCARD" }],
  [
    "contact cards",
    { contactsArrayMessage: { contacts: [{ vcard: "BEGIN:VCARD\nFN:A\nEND:VCARD" }, { vcard: "BEGIN:VCARD\nFN:B\nEND:VCARD" }] } },
    { kind: "contact", body: "BEGIN:VCARD\nFN:A\nEND:VCARD\nBEGIN:VCARD\nFN:B\nEND:VCARD" },
  ],
  ["reaction", { reactionMessage: { key: { id: "TARGET1" }, text: "👍" } }, { kind: "reaction", body: "👍", quotedId: "TARGET1" }],
  ["reaction removed", { reactionMessage: { key: { id: "TARGET1" }, text: "" } }, { kind: "reaction", body: "", quotedId: "TARGET1" }],
  ["poll as readable text", { pollCreationMessageV3: { name: "Almoço?", options: [{ optionName: "Sim" }, { optionName: "Não" }] } }, { kind: "text", body: "Almoço?\n• Sim\n• Não", subtype: "poll" }],
  ["view-once placeholder", { viewOnceMessageV2: { message: { imageMessage: { ...media, caption: "segredo" } } } }, { kind: "unsupported", body: null, media: null, subtype: "view_once" }],
  ["ephemeral wrapper", { ephemeralMessage: { message: { conversation: "Some em 7 dias" } } }, { kind: "text", body: "Some em 7 dias" }],
  ["unknown kind", { eventMessage: { name: "Festa" } }, { kind: "unsupported", body: null, subtype: "eventMessage" }],
  ["edit", { protocolMessage: { type: 14, key: { id: "ORIG1" }, editedMessage: { conversation: "Texto novo" } } }, { type: "edit", id: "ORIG1", body: "Texto novo" }],
  ["edit through the editedMessage wrapper", { editedMessage: { message: { protocolMessage: { type: 14, key: { id: "ORIG2" }, editedMessage: { extendedTextMessage: { text: "Novo" } } } } } }, { type: "edit", id: "ORIG2", body: "Novo" }],
  ["revoke", { protocolMessage: { type: 0, key: { id: "GONE1" } } }, { type: "revoke", id: "GONE1" }],
  ["other protocol message", { protocolMessage: { type: 3 } }, { type: "drop" }],
  ["sender key only (noise)", { senderKeyDistributionMessage: { groupId: "g" }, messageContextInfo: {} }, { type: "drop" }],
  ["poll vote (noise)", { pollUpdateMessage: { pollCreationMessageKey: { id: "P" } } }, { type: "drop" }],
];

describe("normalize", () => {
  it.each(table)("%s", (_name, message, expected) => {
    expect(normalize(message)).toMatchObject(expected);
  });

  it("drops a message without content (stubs)", () => {
    expect(normalize(null)).toEqual({ type: "drop", reason: "no_content" });
  });

  it("keeps binary fields revivable in raw and adds the subtype", () => {
    const raw = rawOf({ key: { id: "A", remoteJid: "5511990000001@s.whatsapp.net", fromMe: false }, message: { imageMessage: { mediaKey: key } }, messageTimestamp: 1700000000 }, "view_once") as Record<string, unknown>;
    expect(raw.subtype).toBe("view_once");
    expect(JSON.stringify(raw)).toContain('"type":"Buffer"');
  });

  it("reads protobuf timestamps in seconds", () => {
    expect(sentAtOf(1700000000).toISOString()).toBe("2023-11-14T22:13:20.000Z");
  });
});
