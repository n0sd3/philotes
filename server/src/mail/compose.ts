// The outgoing message: subject, threading chain and the RFC 5322 source handed to SMTP. Pure (no network).
// The body is plain text in v0.4; Bcc travels only in the envelope.
import { randomUUID } from "node:crypto";
import MailComposer from "nodemailer/lib/mail-composer";
import { mimeEssence, sanitizeFileName } from "../lib/media.js";

export type Recipient = { name: string; address: string };

const MAX_REFERENCES = 10;

/** One line: a line break never becomes a new header. */
export const sanitizeSubject = (value: string) =>
  value
    .replace(/[\r\n]+/g, " ")
    .replace(/\p{Cc}/gu, " ")
    .trim();

const prefixed = (subject: string, pattern: RegExp) => {
  const match = pattern.exec(subject);
  return match ? { prefix: match[1]!, rest: match[2]! } : null;
};

/** "Re: Re: x" becomes "Re: x"; other languages' prefixes (RES:, AW:, SV:) are kept as they are. */
export function replySubject(subject: string): string {
  const base = sanitizeSubject(subject);
  let found = prefixed(base, /^\s*(re|res|aw|sv|antw)\s*:\s*(.*)$/i);
  if (!found) return `Re: ${base}`.trim();
  while (/^re$/i.test(found.prefix)) {
    const inner = prefixed(found.rest, /^\s*(re)\s*:\s*(.*)$/i);
    if (!inner) break;
    found = inner;
  }
  return /^re$/i.test(found.prefix) ? `Re: ${found.rest}`.trim() : `${found.prefix}: ${found.rest}`.trim();
}

export function forwardSubject(subject: string): string {
  const base = sanitizeSubject(subject);
  const found = prefixed(base, /^\s*(fwd?|enc|wg|tr)\s*:\s*(.*)$/i);
  return (found ? `${found.prefix}: ${found.rest}` : `Fwd: ${base}`).trim();
}

const unbracket = (id: string) => id.replace(/^\s*<|>\s*$/g, "").trim();

/**
 * Threading of a reply: In-Reply-To is the parent, References the parent's chain then the parent, at most 10.
 * A parent without References but with In-Reply-To gives that as the chain (RFC 5322 3.6.4), so the grandparent
 * is not lost.
 */
export function referencesFor(parent: { messageId: string | null; references: string[]; inReplyTo: string | null }): {
  inReplyTo?: string;
  references: string[];
} {
  const id = parent.messageId ? unbracket(parent.messageId) : "";
  const chain: string[] = [];
  const earlier = parent.references.length ? parent.references : parent.inReplyTo ? [parent.inReplyTo] : [];
  for (const item of [...earlier.map(unbracket), id]) if (item && !chain.includes(item)) chain.push(item);
  return { ...(id ? { inReplyTo: `<${id}>` } : {}), references: chain.slice(-MAX_REFERENCES).map((item) => `<${item}>`) };
}

// Types a browser renders (and runs) when opened: an attachment never goes out with them.
const ACTIVE_TYPES = new Set(["text/html", "application/xhtml+xml", "image/svg+xml", "text/xml", "application/xml", "text/javascript", "application/javascript", "text/css"]);

/** The type an outgoing attachment is labelled with. */
export function outgoingType(mime: string | undefined): string {
  const type = mimeEssence(mime ?? "");
  if (!/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(type) || ACTIVE_TYPES.has(type)) return "application/octet-stream";
  return type;
}

export type OutgoingAttachment = { filename: string; contentType: string; content: Buffer };

export type ComposeInput = {
  from: Recipient;
  to: Recipient[];
  cc: Recipient[];
  bcc: Recipient[];
  subject: string;
  text: string;
  inReplyTo?: string;
  references?: string[];
  attachments: OutgoingAttachment[];
};

/** The source that goes to SMTP (and to Sent when the provider does not keep a copy). */
export async function buildRawMessage(input: ComposeInput): Promise<{ raw: Buffer; messageId: string; envelope: { from: string; to: string[] } }> {
  const messageId = `<${randomUUID()}@${input.from.address.split("@")[1]!.toLowerCase()}>`;
  const composer = new MailComposer({
    from: input.from,
    to: input.to,
    cc: input.cc,
    // The composer leaves Bcc out of the headers; delivery to it happens through the envelope only.
    bcc: input.bcc,
    subject: sanitizeSubject(input.subject),
    text: input.text,
    messageId,
    date: new Date(),
    ...(input.inReplyTo ? { inReplyTo: input.inReplyTo } : {}),
    ...(input.references?.length ? { references: input.references } : {}),
    // Content is always given: nothing may be read from a path or a URL.
    disableFileAccess: true,
    disableUrlAccess: true,
    attachments: input.attachments.map((a) => ({ filename: sanitizeFileName(a.filename), contentType: outgoingType(a.contentType), content: a.content })),
  });
  const raw = await composer.compile().build();
  return {
    raw,
    messageId,
    envelope: { from: input.from.address, to: [...input.to, ...input.cc, ...input.bcc].map((r) => r.address) },
  };
}
