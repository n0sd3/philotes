// What one WhatsApp message means for Philotes: a stored message of one of the contract's kinds, an edit, a
// revoke, or nothing (protocol noise). Pure: who sent it and where it belongs is decided by the session.
import type { MessageKind } from "@philotes/shared";
import type { proto, WAMessage } from "libzapitu-rf";
import { toJson } from "./authState.js";

export type MediaType = "image" | "video" | "audio" | "document" | "sticker";

export interface MediaSpec {
  type: MediaType;
  content: { mediaKey?: Uint8Array | null; directPath?: string | null; url?: string | null };
  mime: string;
  name: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
}

export type Normalized =
  | { type: "message"; kind: MessageKind; body: string | null; quotedId: string | null; isForwarded: boolean; media: MediaSpec | null; subtype?: string }
  | { type: "edit"; id: string; body: string }
  | { type: "revoke"; id: string }
  | { type: "drop"; reason: string };

const DEFAULT_MIME: Record<MediaType, string> = {
  image: "image/jpeg",
  video: "video/mp4",
  audio: "audio/ogg",
  document: "application/octet-stream",
  sticker: "image/webp",
};

// Wrappers whose payload is the real message. View-once is detected before unwrapping: a linked device never
// receives its media, so it is stored as an unavailable placeholder.
const WRAPPERS = ["ephemeralMessage", "deviceSentMessage", "documentWithCaptionMessage", "editedMessage", "botInvokeMessage"] as const;
const VIEW_ONCE = ["viewOnceMessage", "viewOnceMessageV2", "viewOnceMessageV2Extension"] as const;

// Keys that carry no content of their own for Philotes.
const NOISE = new Set([
  "senderKeyDistributionMessage",
  "messageContextInfo",
  "pollUpdateMessage",
  "secretEncryptedMessage",
  "keepInChatMessage",
  "pinInChatMessage",
  "encReactionMessage",
  "encCommentMessage",
  "associatedChildMessage",
  "albumMessage",
  "messageHistoryBundle",
  "placeholderMessage",
  "stickerSyncRmrMessage",
]);

// protocolMessage types Philotes acts on (proto.Message.ProtocolMessage.Type).
const PROTOCOL_REVOKE = 0;
const PROTOCOL_EDIT = 14;

export function unwrap(message: proto.IMessage | null | undefined): { content: proto.IMessage | null; viewOnce: boolean } {
  let content = message ?? null;
  let viewOnce = false;
  for (let depth = 0; content && depth < 6; depth++) {
    const once = VIEW_ONCE.find((key) => content![key]?.message);
    if (once) {
      viewOnce = true;
      content = content[once]!.message!;
      continue;
    }
    const wrapper = WRAPPERS.find((key) => content![key]?.message);
    if (!wrapper) break;
    content = content[wrapper]!.message!;
  }
  return { content, viewOnce };
}

/** The first key that is content, as the library's getContentType decides, skipping noise. */
function contentType(content: proto.IMessage): string | undefined {
  return Object.keys(content).find((k) => (k === "conversation" || k.includes("Message")) && !NOISE.has(k) && content[k as keyof proto.IMessage] != null);
}

const textOf = (content: proto.IMessage | null | undefined): string | null =>
  content?.conversation ?? content?.extendedTextMessage?.text ?? content?.imageMessage?.caption ?? content?.videoMessage?.caption ?? content?.documentMessage?.caption ?? null;

const num = (value: unknown): number | null => (value == null ? null : Number(value) || null);

function mediaOf(type: MediaType, m: proto.Message.IImageMessage & proto.Message.IVideoMessage & proto.Message.IAudioMessage & proto.Message.IDocumentMessage): MediaSpec {
  const seconds = num(m.seconds);
  return {
    type,
    content: { mediaKey: m.mediaKey, directPath: m.directPath, url: m.url },
    mime: m.mimetype || DEFAULT_MIME[type],
    name: m.fileName || null,
    width: num(m.width),
    height: num(m.height),
    durationMs: seconds ? seconds * 1000 : null,
  };
}

const pollText = (poll: proto.Message.IPollCreationMessage | null | undefined): string =>
  [poll?.name ?? "", ...(poll?.options ?? []).map((option) => `• ${option.optionName ?? ""}`)].join("\n").trim();

const locationText = (l: proto.Message.ILocationMessage | proto.Message.ILiveLocationMessage) =>
  ["name" in l ? l.name : null, "address" in l ? l.address : null, l.degreesLatitude != null && l.degreesLongitude != null ? `${l.degreesLatitude}, ${l.degreesLongitude}` : null]
    .filter(Boolean)
    .join("\n");

export function normalize(message: proto.IMessage | null | undefined): Normalized {
  if (!message) return { type: "drop", reason: "no_content" };
  const { content, viewOnce } = unwrap(message);
  if (viewOnce) return { type: "message", kind: "unsupported", body: null, quotedId: null, isForwarded: false, media: null, subtype: "view_once" };
  if (!content) return { type: "drop", reason: "no_content" };
  const type = contentType(content);
  if (!type) return { type: "drop", reason: "noise" };
  const inner = content[type as keyof proto.IMessage] as { contextInfo?: proto.IContextInfo | null } | null;
  const context = inner && typeof inner === "object" ? inner.contextInfo : null;
  const base = { quotedId: context?.stanzaId || null, isForwarded: !!context?.isForwarded, media: null as MediaSpec | null };
  const message_ = (kind: MessageKind, body: string | null, extra: Partial<typeof base> & { subtype?: string } = {}): Normalized => ({ type: "message", kind, body, ...base, ...extra });

  switch (type) {
    case "conversation":
      return message_("text", content.conversation ?? "");
    case "extendedTextMessage":
      return message_("text", content.extendedTextMessage?.text ?? "");
    case "imageMessage":
      return message_("image", content.imageMessage!.caption || null, { media: mediaOf("image", content.imageMessage!) });
    case "videoMessage":
      return message_("video", content.videoMessage!.caption || null, { media: mediaOf("video", content.videoMessage!) });
    case "ptvMessage":
      return message_("video", null, { media: mediaOf("video", content.ptvMessage!) });
    case "audioMessage":
      return message_("audio", null, { media: mediaOf("audio", content.audioMessage!) });
    case "documentMessage":
      return message_("document", content.documentMessage!.caption || null, { media: mediaOf("document", content.documentMessage!) });
    case "stickerMessage":
      return message_("sticker", null, { media: mediaOf("sticker", content.stickerMessage!) });
    case "locationMessage":
      return message_("location", locationText(content.locationMessage!));
    case "liveLocationMessage":
      return message_("location", locationText(content.liveLocationMessage!));
    case "contactMessage":
      return message_("contact", content.contactMessage!.vcard ?? null);
    case "contactsArrayMessage":
      return message_("contact", (content.contactsArrayMessage!.contacts ?? []).map((c) => c.vcard ?? "").filter(Boolean).join("\n") || null);
    case "reactionMessage": {
      const target = content.reactionMessage!.key?.id;
      if (!target) return { type: "drop", reason: "reaction_without_target" };
      return message_("reaction", content.reactionMessage!.text ?? "", { quotedId: target });
    }
    case "pollCreationMessage":
    case "pollCreationMessageV2":
    case "pollCreationMessageV3":
      return message_("text", pollText(content[type]), { subtype: "poll" });
    case "protocolMessage": {
      const p = content.protocolMessage!;
      const id = p.key?.id;
      if (p.type === PROTOCOL_REVOKE && id) return { type: "revoke", id };
      if (p.type === PROTOCOL_EDIT && id) {
        const body = textOf(p.editedMessage);
        return body === null ? { type: "drop", reason: "edit_without_text" } : { type: "edit", id, body };
      }
      return { type: "drop", reason: "protocol" };
    }
    default:
      return message_("unsupported", null, { subtype: type });
  }
}

/** The message as JSON for `messages.raw`: binary fields as base64 (revived by fromJson), plus Philotes' subtype. */
export function rawOf(message: WAMessage, subtype?: string): unknown {
  const raw = JSON.parse(toJson({ key: message.key, message: message.message, messageTimestamp: message.messageTimestamp })) as Record<string, unknown>;
  return subtype ? { ...raw, subtype } : raw;
}

/** Seconds (number or protobuf Long) to a Date; now when missing. */
export function sentAtOf(timestamp: WAMessage["messageTimestamp"]): Date {
  const seconds = Number(timestamp ?? 0);
  return seconds > 0 ? new Date(seconds * 1000) : new Date();
}
