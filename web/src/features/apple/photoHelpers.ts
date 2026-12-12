// Pure helpers of the Photos page: month groups, durations, the addresses of the byte routes.
import type { ApplePhoto, ApplePhotoCounts } from "@philotes/shared";

export type PhotoGroup = { key: string; /** Null: photos without a date. */ label: string | null; items: ApplePhoto[] };

/** Month of `takenAt` in the account's time zone, as "2026-03". */
function monthKey(iso: string, timeZone: string | undefined): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit" }).formatToParts(new Date(iso));
  const part = (type: "year" | "month") => parts.find((p) => p.type === type)!.value;
  return `${part("year")}-${part("month")}`;
}

/** The library's pages (newest first) grouped by month; photos with no date go last. */
export function groupByMonth(items: ApplePhoto[], locale: string, timeZone: string | undefined): PhotoGroup[] {
  const groups = new Map<string, PhotoGroup>();
  for (const photo of items) {
    const key = photo.takenAt ? monthKey(photo.takenAt, timeZone) : "unknown";
    let group = groups.get(key);
    if (!group) {
      const label = photo.takenAt ? new Intl.DateTimeFormat(locale, { timeZone, month: "long", year: "numeric" }).format(new Date(photo.takenAt)) : null;
      group = { key, label, items: [] };
      groups.set(key, group);
    }
    group.items.push(photo);
  }
  const unknown = groups.get("unknown");
  groups.delete("unknown");
  return [...groups.values(), ...(unknown ? [unknown] : [])];
}

/** "0:07", "1:05", "1:02:03". */
export function durationText(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

export type PhotoScope = { view: "all" | "favorites" | "videos" | "screenshots" } | { album: string };

/** The size of what the page shows, for "12 of 340"; null while the counts are not known. */
export function scopeCount(counts: ApplePhotoCounts | undefined, scope: PhotoScope): number | null {
  if (!counts) return null;
  return "album" in scope ? (counts.albums.find((a) => a.id === scope.album)?.count ?? null) : counts[scope.view];
}

const base = (id: string) => `/api/v1/apple/photos/${encodeURIComponent(id)}`;
export const photoThumbUrl = (id: string, size: "s" | "m") => `${base(id)}/thumb?size=${size}`;
export const photoFullUrl = (id: string) => `${base(id)}/full`;
export const photoOriginalUrl = (id: string) => `${base(id)}/original`;
