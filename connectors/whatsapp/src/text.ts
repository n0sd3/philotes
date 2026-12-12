// Phone digits and message markup as WhatsApp expects them.

/** Bare digits of a phone or of a jid's user part ("5511990000001:12@s.whatsapp.net" → "5511990000001"). */
export const digitsOf = (value: string | null | undefined): string => (value ?? "").split("@")[0]!.split(":")[0]!.replace(/\D/g, "");

/**
 * The spellings a typed number may have on the server: Brazilian mobiles exist with and without the ninth digit
 * (the server often answers without it, address books store it with it). Only mobiles change; landlines and
 * other countries keep their single form. Numbers of 10–11 digits are taken as Brazilian without the 55 prefix.
 */
export function phoneVariants(typed: string): string[] {
  let digits = digitsOf(typed);
  if (!typed.trim().startsWith("+") && (digits.length === 10 || digits.length === 11)) digits = `55${digits}`;
  if (/^55\d{2}[6-9]\d{7}$/.test(digits)) return [digits, `${digits.slice(0, 4)}9${digits.slice(4)}`];
  if (/^55\d{2}9[6-9]\d{7}$/.test(digits)) return [digits, `${digits.slice(0, 4)}${digits.slice(5)}`];
  return digits ? [digits] : [];
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A delimiter opens right before text and closes right after it, with no letter or digit outside:
// "5*2*3" and "a * b" are not markup.
const delimited = (mark: string): RegExp => {
  const m = escapeRegExp(mark);
  const first = escapeRegExp(mark[0]!);
  return new RegExp(`(^|[^\\p{L}\\p{N}${first}])${m}(?=[^\\s${first}])([^\\n]*?[^\\s${first}])${m}(?![\\p{L}\\p{N}${first}])`, "gu");
};

const MARKDOWN_TO_WHATSAPP: Array<[RegExp, string]> = [
  [delimited("**"), "$1*$2*"],
  [delimited("~~"), "$1~$2~"],
];

// Code spans, links, domains with a path and e-mail addresses are never markup (`~`, `*`, `__` are common in them).
const UNTOUCHED = /(```[\s\S]*?```|`[^`\n]+`|(?:https?:\/\/|www\.)\S+|[\w.-]*\w\.[a-z]{2,}\/\S*|[\w.+~-]+@[\w-]+(?:\.[\w-]+)+)/i;

/**
 * Markdown bold and strike-through (`**x**`, `~~x~~`) become WhatsApp's `*x*` and `~x~`; text already in
 * WhatsApp markup (`*x*`, `_x_`, `~x~`) passes unchanged. `__x__` and `||x||` stay as typed.
 */
export const toWhatsAppMarkup = (text: string): string =>
  text
    .split(UNTOUCHED)
    .map((part, i) => (i % 2 === 1 ? part : MARKDOWN_TO_WHATSAPP.reduce((acc, [re, to]) => acc.replace(re, to), part)))
    .join("");
