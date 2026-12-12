// Pure conversion of one Matrix timeline event into what the host stores: a message, an edit, a delete, or a drop
// reason. Philotes renders WhatsApp-style marks (*bold*, _italic_, ~strike~, `code`, ``` blocks), so the HTML the
// bridges put in `formatted_body` is read back into those marks.
import type { MessageKind } from "@philotes/shared";
import { isBridgeBot, type Network } from "./networks.js";

export type MatrixContent = Record<string, unknown> & {
  msgtype?: string;
  body?: string;
  format?: string;
  formatted_body?: string;
  url?: string;
  file?: unknown;
  filename?: string;
  geo_uri?: string;
  info?: { mimetype?: string; size?: number };
  external_url?: unknown;
  redacts?: string;
  membership?: string;
  displayname?: string;
  name?: string;
  "m.new_content"?: MatrixContent;
  "m.relates_to"?: { rel_type?: string; event_id?: string; key?: string; "m.in_reply_to"?: { event_id?: string } };
};

export type MatrixEvent = {
  type: string;
  event_id?: string;
  sender?: string;
  state_key?: string;
  origin_server_ts?: number;
  /** Redaction target before room version 11; content.redacts from then on. */
  redacts?: string;
  content?: MatrixContent;
  unsigned?: { transaction_id?: string };
};

export type EventContext = { network: Network; userId: string; selfGhost: string | null };

export type DropLevel = "warn" | "info" | null;

export type IncomingMedia = { mxc: string; name: string | null; mime: string | null };

export type Converted =
  | { type: "drop"; reason: string; level: DropLevel }
  | { type: "edit"; targetId: string; body: string; fromMe: boolean; editedAt: Date }
  | { type: "delete"; targetId: string; fromMe: boolean }
  | {
      type: "message";
      id: string;
      fromMe: boolean;
      kind: MessageKind;
      /** The body when the file (if any) was stored. */
      body: string | null;
      /** The body when the file could not be stored: what the file was. */
      bodyWithoutMedia: string | null;
      quotedId: string | null;
      sentAt: Date;
      clientId: string | null;
      ack?: number;
      media?: IncomingMedia;
    };

const MEDIA_KINDS: Record<string, MessageKind> = { "m.image": "image", "m.video": "video", "m.audio": "audio", "m.file": "document" };
const TEXT_TYPES = new Set(["m.text", "m.notice"]);
/** Our sends whose echo must not be stored: the caption (the media row holds it) and reactions. */
const DROPPED_TXN = /^(caption|react)~/;
/** mautrix puts the quoted text in front of a reply's body: ">" lines, then one blank line. */
const REPLY_FALLBACK = /^(?:>[^\n]*\n)+\n/;

const drop = (reason: string, level: DropLevel): Converted => ({ type: "drop", reason, level });

export const isFromMe = (sender: string | undefined, ctx: EventContext) => !!sender && (sender === ctx.userId || sender === ctx.selfGhost);

/** The text of a content: its HTML read back into marks when there is any, otherwise `body`. */
export function textOf(content: MatrixContent): string {
  if (content.format === "org.matrix.custom.html" && typeof content.formatted_body === "string" && content.formatted_body) {
    return htmlToMarks(content.formatted_body);
  }
  const body = typeof content.body === "string" ? content.body : "";
  return content["m.relates_to"]?.["m.in_reply_to"] ? body.replace(REPLY_FALLBACK, "") || body : body;
}

type Slide = { header_title_text?: string; header_subtitle_text?: string };
const slideOf = (content: MatrixContent) => (content["fi.mau.meta.unsupported_slide_content"] as { xma?: Slide } | undefined)?.xma;

/** "lat, lng" from `geo:LAT,LNG[,ALT][;params]`, or null when out of range or malformed. */
export function coordinatesOf(geoUri: unknown): string | null {
  const m = /^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,-?\d+(?:\.\d+)?)?(?:;.*)?$/.exec(typeof geoUri === "string" ? geoUri : "");
  if (!m || Math.abs(Number(m[1])) > 90 || Math.abs(Number(m[2])) > 180) return null;
  return `${m[1]}, ${m[2]}`;
}

/** A post, Reel or story on Instagram, without the tracking query: `https://www.instagram.com/<path>`. */
export function instagramShareUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || !/(^|\.)instagram\.com$/i.test(url.hostname) || url.pathname === "/") return null;
  return `https://www.instagram.com${url.pathname}`;
}

export const redactionTarget = (event: MatrixEvent): string | undefined => event.content?.redacts || event.redacts;

export function convertEvent(event: MatrixEvent, ctx: EventContext): Converted {
  if (event.state_key !== undefined) return drop(event.type, null);
  const content = event.content ?? {};
  const fromMe = isFromMe(event.sender, ctx);
  const sentAt = new Date(event.origin_server_ts ?? Date.now());
  const txn = event.sender === ctx.userId ? event.unsigned?.transaction_id : undefined;
  if (txn && DROPPED_TXN.test(txn)) return drop("own echo", null);

  if (event.type === "m.room.encrypted") return drop("m.room.encrypted", "warn");
  if (event.type === "m.room.redaction") {
    const target = redactionTarget(event);
    return target ? { type: "delete", targetId: target, fromMe } : drop("m.room.redaction without target", null);
  }
  if (event.type === "m.reaction") {
    const rel = content["m.relates_to"];
    if (rel?.rel_type !== "m.annotation" || !rel.key || !rel.event_id) return drop("m.reaction invalid", null);
    // Only Philotes writes as our Matrix user: the service already stored this reaction.
    if (event.sender === ctx.userId) return drop("own echo", null);
    return message(event, ctx, { kind: "reaction", body: rel.key, quotedId: rel.event_id });
  }
  if (event.type === "m.sticker") {
    if (!content.url) return drop("m.sticker without url", "warn");
    const emoji = typeof content.body === "string" ? content.body : null;
    return message(event, ctx, { kind: "sticker", body: null, bodyWithoutMedia: emoji, media: mediaOf(content, null) });
  }
  if (event.type !== "m.room.message") return drop(event.type, null);

  const rel = content["m.relates_to"];
  if (rel?.rel_type === "m.replace") {
    const replacement = content["m.new_content"];
    if (!replacement || !rel.event_id) return drop("m.replace without m.new_content", "warn");
    // Our edits are recorded by the service when sent; their echo would be compared against a wire form.
    if (event.sender === ctx.userId) return drop("own echo", null);
    return { type: "edit", targetId: rel.event_id, body: textOf(replacement), fromMe, editedAt: sentAt };
  }

  const msgtype = content.msgtype ?? "";
  const slide = slideOf(content);
  if (slide) {
    // The bridge's own rendering of a text of ours that Instagram turned into a card: already stored as sent.
    if (fromMe) return drop("own card echo", null);
    const text = [slide.header_title_text, slide.header_subtitle_text].filter(Boolean).join(": ");
    return message(event, ctx, { kind: "text", body: text || textOf(content) });
  }
  if (msgtype === "m.notice" && event.sender && isBridgeBot(event.sender)) return drop("m.notice from the bridge bot", "info");
  if (TEXT_TYPES.has(msgtype)) return message(event, ctx, { kind: "text", body: textOf(content) });
  if (msgtype === "m.emote") {
    const text = textOf(content);
    return message(event, ctx, { kind: "text", body: text ? `_${text}_` : text });
  }
  if (msgtype === "m.location") {
    const coordinates = coordinatesOf(content.geo_uri);
    const body = [typeof content.body === "string" ? content.body : "", coordinates].filter(Boolean).join("\n");
    return body ? message(event, ctx, { kind: "location", body }) : drop("m.location empty", "warn");
  }
  const mediaKind = MEDIA_KINDS[msgtype];
  if (mediaKind) {
    if (!content.url) return drop(content.file ? "media without url (encrypted)" : "media without url", "warn");
    const plain = typeof content.body === "string" ? content.body : "";
    // MSC2530: with `filename`, `body` is the caption; without it, `body` is the file name.
    const fileName = typeof content.filename === "string" && content.filename ? content.filename : plain;
    const caption = content.filename ? textOf(content) : "";
    const share = ctx.network.channel === "instagram" && (mediaKind === "image" || mediaKind === "video") ? instagramShareUrl(content.external_url) : null;
    return message(event, ctx, {
      kind: mediaKind,
      body: share ?? (caption || null),
      bodyWithoutMedia: share ?? (caption || fileName || null),
      media: mediaOf(content, fileName),
    });
  }
  const text = textOf(content);
  return text ? message(event, ctx, { kind: "unsupported", body: text }) : drop(`m.room.message/${msgtype || "no msgtype"}`, "warn");
}

const mediaOf = (content: MatrixContent, name: string | null): IncomingMedia => ({
  mxc: content.url as string,
  name: name || null,
  mime: typeof content.info?.mimetype === "string" ? content.info.mimetype : null,
});

function message(
  event: MatrixEvent,
  ctx: EventContext,
  parts: { kind: MessageKind; body: string | null; bodyWithoutMedia?: string | null; quotedId?: string; media?: IncomingMedia },
): Converted {
  const fromMe = isFromMe(event.sender, ctx);
  const txn = event.sender === ctx.userId ? event.unsigned?.transaction_id : undefined;
  const clientId = txn && !txn.includes("~") ? txn : null;
  const body = parts.body || null;
  return {
    type: "message",
    id: event.event_id!,
    fromMe,
    kind: parts.kind,
    body,
    bodyWithoutMedia: parts.bodyWithoutMedia === undefined ? body : parts.bodyWithoutMedia || null,
    quotedId: parts.quotedId ?? event.content?.["m.relates_to"]?.["m.in_reply_to"]?.event_id ?? null,
    sentAt: new Date(event.origin_server_ts ?? Date.now()),
    clientId,
    // Sent from elsewhere (the phone): the server already took it.
    ...(fromMe && !clientId && { ack: 2 }),
    // Our own echo is never downloaded again: the row it adopts already has the file.
    ...(parts.media && !clientId && { media: parts.media }),
  };
}

// ---- HTML → marks ----

const decode = (value: string): string =>
  value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec: string) => safeCodePoint(Number(dec)))
    .replace(/&amp;/g, "&");

const safeCodePoint = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");
const stripTags = (value: string): string => value.replace(/<[^>]*>/g, "");

/** The HTML the bridges write (Telegram, Meta, Discord) read back into WhatsApp-style marks; other tags become text. */
export function htmlToMarks(html: string): string {
  const kept: string[] = [];
  const keep = (text: string) => `\uE000${kept.push(text) - 1}\uE000`;
  let out = html
    .replace(/<mx-reply>[\s\S]*?<\/mx-reply>/gi, "")
    .replace(/<pre[^>]*>(?:<code[^>]*>)?([\s\S]*?)(?:<\/code>)?<\/pre>/gi, (_m, code: string) => keep(`\n\`\`\`\n${decode(stripTags(code)).replace(/\n$/, "")}\n\`\`\`\n`))
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, (_m, code: string) => keep(`\`${decode(stripTags(code))}\``))
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>\s*<p[^>]*>/gi, "\n")
    // A loose paragraph (the Meta bridge wraps links in one) must not stick to the text before it.
    .replace(/<\/?p[^>]*>/gi, "\n")
    .replace(/<(strong|b)>([\s\S]*?)<\/\1>/gi, "*$2*")
    .replace(/<(em|i)>([\s\S]*?)<\/\1>/gi, "_$2_")
    .replace(/<(u|ins)>([\s\S]*?)<\/\1>/gi, "$2")
    .replace(/<(del|s|strike)>([\s\S]*?)<\/\1>/gi, "~$2~")
    .replace(/<img[^>]*\balt="([^"]*)"[^>]*>/gi, "$1")
    .replace(/<a href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, label: string) => {
      const text = stripTags(label);
      // Mentions point at matrix.to: the name is what matters.
      if (/^https:\/\/matrix\.to\//.test(href) || decode(text) === decode(href)) return text;
      // A shortened URL as label (Meta drops the query): the whole URL is the useful one.
      if (/^https?:\/\//.test(decode(text).trim())) return href;
      return `${text} (${href})`;
    })
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, inner: string) =>
      `\n${inner
        .replace(/^\n+|\n+$/g, "")
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n")}\n`,
    );
  out = decode(stripTags(out))
    .replace(/^\n+|\n+$/g, "")
    .replace(/\n{3,}/g, "\n\n");
  return out
    .replace(/\uE000(\d+)\uE000/g, (_m, i: string) => kept[Number(i)]!)
    .replace(/^\n+|\n+$/g, "")
    .replace(/\n{2,}(```)/g, "\n$1")
    .replace(/(```)\n{2,}/g, "$1\n");
}
