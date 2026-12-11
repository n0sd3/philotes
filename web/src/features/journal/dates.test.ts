import type { JournalEntry } from "@philotes/shared";
import { describe, expect, it } from "vitest";
import { groupByMonth } from "./dates";

const entry = (id: string, happenedOn: string) =>
  ({ id, happenedOn, kind: "note", title: id, body: null, people: [], createdAt: "", updatedAt: "" }) as JournalEntry;

describe("journal dates", () => {
  it("groups consecutive entries by month", () => {
    const groups = groupByMonth([entry("a", "2026-03-31"), entry("b", "2026-03-01"), entry("c", "2026-02-28")]);
    expect(groups.map((g) => [g.month, g.entries.map((e) => e.id)])).toEqual([
      ["2026-03", ["a", "b"]],
      ["2026-02", ["c"]],
    ]);
  });
});
