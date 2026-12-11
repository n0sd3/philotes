/** Unaccented, lower-case, single-spaced join of the parts: the format of `people.search_text`. */
export function normalizeForSearch(...parts: ReadonlyArray<string | null | undefined>): string {
  return parts
    .filter((p): p is string => !!p)
    .join(" ")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Escapes the LIKE wildcards (and the escape character itself) typed by the user. */
export const escapeLike = (text: string): string => text.replace(/[\\%_]/g, "\\$&");
