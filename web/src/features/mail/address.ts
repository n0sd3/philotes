import { mailAddressSchema, type MailAddress } from "@philotes/shared";

export type ParsedRecipient = { name: string; address: string; valid: boolean };

/** Splits at commas, semicolons and line breaks that are outside quotes and outside `<...>`; the last part is what is still being typed. */
export function splitRecipients(text: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  let angle = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === "<") angle = true;
    else if (!quoted && char === ">") angle = false;
    if (!quoted && !angle && (char === "," || char === ";" || char === "\n")) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  parts.push(current);
  return parts;
}

/** `Name <a@b>`, `"Last, First" <a@b>`, `<a@b>` or `a@b`. A piece that is not an address stays as typed, invalid. */
function parseOne(piece: string): ParsedRecipient {
  const angled = /^(.*)<([^<>]*)>\s*$/.exec(piece);
  const address = (angled ? angled[2]! : piece).trim().toLowerCase();
  const name = angled ? angled[1]!.trim().replace(/^"(.*)"$/, "$1").replace(/\\(.)/g, "$1").trim() : "";
  const valid = mailAddressSchema.safeParse(address).success;
  return { name: valid ? name : "", address: valid ? address : piece, valid };
}

/** Recipients typed or pasted into a field, in order, without repeats. */
export function parseRecipients(text: string): ParsedRecipient[] {
  const seen = new Set<string>();
  return splitRecipients(text)
    .map((part) => part.trim())
    .filter(Boolean)
    .map(parseOne)
    .filter((r) => {
      const key = r.address.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

export const isValidAddress = (address: string) => mailAddressSchema.safeParse(address.trim()).success;

/** "Ana <ana@example.com>" with the name quoted when it holds punctuation that would change the meaning. */
export function formatAddress(a: Pick<MailAddress, "name" | "address">): string {
  if (!a.name) return a.address;
  return /[",;<>@]/.test(a.name) ? `"${a.name.replace(/(["\\])/g, "\\$1")}" <${a.address}>` : `${a.name} <${a.address}>`;
}

/** What to show for a person in the list or the reader: the name, else the address. */
export const displayAddress = (a: Pick<MailAddress, "name" | "address"> | null | undefined) => (a ? a.name || a.address : "");
