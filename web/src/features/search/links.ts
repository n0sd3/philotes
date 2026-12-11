import type { SearchResults } from "@philotes/shared";
import { formatDay } from "../dates/format";

// Where a result opens. Groups and journal entries have no page of their own: they open their list.
export const personPath = (id: string) => `/people/${id}`;
export const GROUPS_PATH = "/groups";
/** The journal filtered by the same words, so the matching entries come first. */
export const journalPath = (q: string) => `/journal?q=${encodeURIComponent(q)}`;
export const searchPath = (q: string) => `/search?q=${encodeURIComponent(q)}`;

/** First line that identifies a journal entry: its title, else the start of its body, else its date. */
export function journalLabel(entry: SearchResults["journal"][number], locale: string): string {
  return entry.title || entry.snippet || formatDay(entry.happenedOn, locale, { dateStyle: "medium" });
}
