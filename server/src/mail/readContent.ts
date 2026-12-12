// The content of one message: what comes from its source and never changes under the same UIDVALIDITY and uid,
// so the sessions may remember it for a while (opening it again, replying or forwarding does not download again).
// Flags and envelope are read again on every open.
import type { MailAddress } from "@philotes/shared";
import { type ParsedMail, simpleParser } from "mailparser";
import type { FetchMessageObject } from "imapflow";
import { mailNotFound } from "./errors.js";
import { type BodyParts, normalizeMessageId, pickBodyParts } from "./messageView.js";
import { MAIL_LIMITS } from "./providers.js";
import { htmlToText, sanitizeMailHtml } from "./sanitize.js";
import type { MailClient } from "./sessions.js";

export type MessageContent = {
  text: string;
  html: string;
  remoteImageCount: number;
  truncated: boolean;
  replyTo: MailAddress[];
  embeddedIds: string[];
};

const INLINE_TYPES = /^image\/(png|jpe?g|gif|webp)$/i;

type RawContent = { html: string | null; text: string | null; inlineImages: Map<string, string>; headers: ParsedMail; cut: boolean };

const dataUri = (type: string, content: Buffer) => `data:${type.toLowerCase()};base64,${content.toString("base64")}`;

// skipImageLinks: by default mailparser turns every cid: image into a data URI with no size limit; the capped map
// below does it instead.
const PARSE_OPTIONS = { skipHtmlToText: true, skipImageLinks: true };

async function readFull(client: MailClient, uid: number): Promise<RawContent> {
  const full = await client.fetchOne(String(uid), { uid: true, source: true }, { uid: true });
  if (!full || !full.source) throw mailNotFound("message");
  const parsed = await simpleParser(full.source, PARSE_OPTIONS);
  const inlineImages = new Map<string, string>();
  let total = 0;
  for (const attachment of parsed.attachments) {
    const cid = normalizeMessageId(attachment.cid);
    if (!cid || !INLINE_TYPES.test(attachment.contentType) || attachment.size > MAIL_LIMITS.inlineImageMaxBytes || total + attachment.size > MAIL_LIMITS.inlineTotalMaxBytes) continue;
    total += attachment.size;
    inlineImages.set(cid, dataUri(attachment.contentType, attachment.content));
  }
  return { html: parsed.html || null, text: parsed.text || null, inlineImages, headers: parsed, cut: false };
}

/** One part, decoded by imapflow, up to `maxBytes`: the rest is discarded and the body marked cut. */
async function readPart(client: MailClient, uid: number, part: string, maxBytes: number): Promise<{ bytes: Buffer; cut: boolean } | null> {
  const downloaded = await client.download(String(uid), part, { uid: true });
  if (!downloaded.content) return null;
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of downloaded.content) {
    const buffer = Buffer.from(chunk as Buffer);
    chunks.push(buffer.subarray(0, Math.max(0, maxBytes - total)));
    total += buffer.length;
    // Past the cap, not at it: a part of exactly maxBytes ends by itself and is complete.
    if (total > maxBytes) {
      downloaded.content.destroy();
      break;
    }
  }
  return { bytes: Buffer.concat(chunks), cut: total > maxBytes };
}

/**
 * The part's bytes as text in its declared charset. imapflow undoes the transfer encoding only, so the bytes are
 * handed to mailparser as a one-part message (the same decoder the small messages go through).
 */
async function decodeBody(bytes: Buffer, type: "text/html" | "text/plain", charset: string | null): Promise<string> {
  // Anything that is not a plain token never reaches the synthetic header.
  if (!charset || /^utf-?8$/i.test(charset) || !/^[\w.:-]+$/.test(charset)) return bytes.toString("utf8");
  const head = Buffer.from(`Content-Type: ${type}; charset=${charset}\r\nContent-Transfer-Encoding: 8bit\r\n\r\n`);
  const parsed = await simpleParser(Buffer.concat([head, bytes]), PARSE_OPTIONS);
  return (type === "text/html" ? parsed.html || "" : parsed.text) || "";
}

async function readPartial(client: MailClient, uid: number, parts: BodyParts): Promise<RawContent> {
  const headerRow = await client.fetchOne(String(uid), { uid: true, headers: true }, { uid: true });
  if (!headerRow) throw mailNotFound("message");
  const headers = await simpleParser(Buffer.concat([headerRow.headers ?? Buffer.alloc(0), Buffer.from("\r\n")]), PARSE_OPTIONS);
  const html = parts.html ? await readPart(client, uid, parts.html.part, MAIL_LIMITS.bodyPartMaxBytes) : null;
  const text = parts.text ? await readPart(client, uid, parts.text.part, MAIL_LIMITS.bodyPartMaxBytes) : null;
  const inlineImages = new Map<string, string>();
  let total = 0;
  for (const image of parts.inline) {
    if (!INLINE_TYPES.test(image.contentType) || image.size > MAIL_LIMITS.inlineImageMaxBytes) continue;
    if (total + image.size > MAIL_LIMITS.inlineTotalMaxBytes) break;
    const content = await readPart(client, uid, image.part, MAIL_LIMITS.inlineImageMaxBytes);
    if (!content?.bytes.length || content.cut) continue;
    total += content.bytes.length;
    inlineImages.set(image.contentId, dataUri(image.contentType, content.bytes));
  }
  return {
    html: html ? await decodeBody(html.bytes, "text/html", parts.html!.charset) : null,
    text: text ? await decodeBody(text.bytes, "text/plain", parts.text!.charset) : null,
    inlineImages,
    headers,
    cut: Boolean(html?.cut || text?.cut),
  };
}

/** Reads the content; above the partial-read size only the header block, the body parts and the inline images are downloaded. */
export async function readMessageContent(client: MailClient, meta: FetchMessageObject): Promise<MessageContent> {
  const parts = (meta.size ?? 0) > MAIL_LIMITS.partialReadBytes ? pickBodyParts(meta.bodyStructure) : null;
  const raw = parts && (parts.html || parts.text) ? await readPartial(client, meta.uid, parts) : await readFull(client, meta.uid);
  const sanitized = raw.html ? sanitizeMailHtml(raw.html, { inlineImages: raw.inlineImages }) : null;
  const fullText = raw.text || (raw.html ? htmlToText(raw.html) : "");
  return {
    text: fullText.slice(0, MAIL_LIMITS.textMaxChars),
    html: sanitized?.html ?? "",
    remoteImageCount: sanitized?.remoteImageCount ?? 0,
    truncated: raw.cut || Boolean(sanitized?.truncated) || fullText.length > MAIL_LIMITS.textMaxChars,
    replyTo: (raw.headers.replyTo?.value ?? []).flatMap((a) => (a.address ? [{ name: (a.name ?? "").trim(), address: a.address.toLowerCase() }] : [])),
    embeddedIds: sanitized?.embeddedIds ?? [],
  };
}
