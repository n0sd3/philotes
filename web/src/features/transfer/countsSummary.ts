import type { TFunction } from "i18next";

const KEYS = ["people", "groups", "importantDates", "relationships", "reminders", "journalEntries"] as const;

/** "3 people · 1 new group · 2 important dates": the non-zero counts that the import shows, in a fixed order. */
export function countsSummary(t: TFunction, counts: Partial<Record<(typeof KEYS)[number], number>>): string {
  return KEYS.flatMap((key) => {
    const count = counts[key] ?? 0;
    return count > 0 ? [t(`transfer.preview.counts.${key}`, { count })] : [];
  }).join(" · ");
}
