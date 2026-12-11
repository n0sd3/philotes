import type { PersonContactPointKind } from "@philotes/shared";

/** Up to two letters for the avatar: first letters of the first and last words. */
export function personInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return letters.map((w) => Array.from(w!)[0]!.toUpperCase()).join("");
}

/**
 * Link for a contact value; only http(s) for web addresses, so a stored `javascript:` value never becomes a link.
 * An e-mail links only when it is a plain address: `?`, `&`, `,` or a second `@` could add hidden recipients or fields.
 */
export function contactHref(kind: PersonContactPointKind, value: string): string | undefined {
  if (kind === "phone") {
    const digits = value.replace(/[^\d+]/g, "");
    return /\d/.test(digits) ? `tel:${digits}` : undefined;
  }
  // shortcut: internationalized (non-ASCII) addresses get no link; allow them if the owner needs it.
  if (kind === "email") return /^[\w.+-]+@[A-Za-z0-9.-]+$/.test(value) ? `mailto:${value}` : undefined;
  if ((kind === "url" || kind === "social") && /^https?:\/\//i.test(value)) return value;
  return undefined;
}
