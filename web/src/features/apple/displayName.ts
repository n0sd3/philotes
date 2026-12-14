// A name that comes from iCloud is shown without the characters that can make it read as something else.
// The real name still goes to the server untouched; only what is drawn on the screen is cleaned.

/** Bidirectional controls (U+061C, U+200E/F, U+202A-E, U+2066-9) and control characters (C0, DEL, C1). */
function hidden(code: number): boolean {
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x61c || code === 0x200e || code === 0x200f || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);
}

export function displayName(name: string): string {
  return [...name].filter((c) => !hidden(c.codePointAt(0)!)).join("");
}
