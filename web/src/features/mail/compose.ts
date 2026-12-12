import type { MailAddress, MailMessage } from "@philotes/shared";

// Reply and forward texts are made here, not on the server, so they follow the owner's language. The server only
// reads the threading headers from the original.

const REPLY_LIMIT = 20_000;
const REPLY_PREFIX = /^\s*re\s*:\s*/i;
// Prefixes other mail programs and languages put on a reply or a forward: kept, never doubled with ours.
const OTHER_REPLY_PREFIX = /^\s*(res|aw|sv|vs|antw|odp|rif|r)\s*:/i;
const FORWARD_PREFIX = /^\s*(fwd?)\s*:\s*/i;
const OTHER_FORWARD_PREFIX = /^\s*(enc|tr|wg|rv|i|vs|doorgestuurd)\s*:/i;

/** `Re: x`, never `Re: Re: x`; a reply prefix of another language is kept as it is. */
export function replySubject(subject: string): string {
  const text = subject.trim();
  if (REPLY_PREFIX.test(text)) {
    let rest = text;
    while (REPLY_PREFIX.test(rest)) rest = rest.replace(REPLY_PREFIX, "");
    return `Re: ${rest}`;
  }
  if (OTHER_REPLY_PREFIX.test(text)) return text;
  return `Re: ${text}`.trim();
}

/** `Fwd: x`, never `Fwd: Fwd: x`; a forward prefix of another language is kept as it is. */
export function forwardSubject(subject: string): string {
  const text = subject.trim();
  if (FORWARD_PREFIX.test(text)) {
    let rest = text;
    while (FORWARD_PREFIX.test(rest)) rest = rest.replace(FORWARD_PREFIX, "");
    return `Fwd: ${rest}`;
  }
  if (OTHER_FORWARD_PREFIX.test(text)) return text;
  return `Fwd: ${text}`.trim();
}

const key = (a: Pick<MailAddress, "address">) => a.address.trim().toLowerCase();

function unique(list: MailAddress[], skip: Set<string>): MailAddress[] {
  const out: MailAddress[] = [];
  for (const a of list) {
    if (!a.address || skip.has(key(a))) continue;
    skip.add(key(a));
    out.push(a);
  }
  return out;
}

type Origin = Pick<MailMessage, "from" | "to" | "cc" | "replyTo">;

/**
 * Who a reply goes to: Reply-To, else the sender. A message this account sent goes back to its own recipients.
 * Reply all keeps the other To and Cc addresses in Cc, without our own address and without repeats.
 */
export function replyTargets(message: Origin, own: string, all: boolean): { to: MailAddress[]; cc: MailAddress[] } {
  const me = own.trim().toLowerCase();
  const fromMe = message.from !== null && key(message.from) === me;
  const primary = fromMe ? message.to : message.replyTo.length > 0 ? message.replyTo.slice(0, 1) : message.from ? [message.from] : [];
  const skip = new Set([me]);
  const to = unique(primary, skip);
  // A message to ourselves only: the reply goes back to us rather than nowhere.
  const target = to.length > 0 ? to : primary.length > 0 ? primary.slice(0, 1) : [];
  if (!all) return { to: target, cc: [] };
  const toKeys = new Set(target.map(key));
  const cc = unique([...message.to, ...message.cc], new Set([me, ...toKeys]));
  return { to: target, cc };
}

/** Reply all is offered only when it would reach someone a plain reply does not. */
export const hasOtherRecipients = (message: Origin, own: string): boolean => replyTargets(message, own, true).cc.length > 0;

/** `> ` before every line; a long original is cut with `> […]`. */
export function quoteText(text: string, limit = REPLY_LIMIT): string {
  const cut = text.length > limit;
  const lines = (cut ? text.slice(0, limit) : text).replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n");
  return [...lines.map((line) => (line.startsWith(">") ? `>${line}` : `> ${line}`.trimEnd())), ...(cut ? ["> […]"] : [])].join("\n");
}

/** The body of a reply: an empty line for the owner to write on, then the header line and the quoted original. */
export const replyBody = (header: string, original: string) => `\n\n${header}\n${quoteText(original)}\n`;

export type ForwardLabels = { title: string; from: string; date: string; subject: string; to: string; attachments: string };

/** The block above a forwarded text; a forward does not carry attachments, so their names are listed. */
export function forwardBlock(labels: ForwardLabels, m: { from: string; date: string; subject: string; to: string; attachmentNames: string[]; text: string }): string {
  const lines = [`---------- ${labels.title} ----------`, `${labels.from}: ${m.from}`, `${labels.date}: ${m.date}`, `${labels.subject}: ${m.subject}`, `${labels.to}: ${m.to}`];
  if (m.attachmentNames.length > 0) lines.push(`${labels.attachments}: ${m.attachmentNames.join(", ")}`);
  return `\n\n${lines.join("\n")}\n\n${m.text.replace(/\r\n?/g, "\n").replace(/\n+$/, "")}\n`;
}
