import type { Person } from "@philotes/shared";
import { describe, expect, it } from "vitest";
import { buildKeep, conflictingFields } from "./mergeChoices";

const person = (over: Partial<Person>): Person => ({
  id: "01900000-0000-7000-8000-000000000001",
  firstName: null,
  lastName: null,
  nickname: null,
  displayName: "Ana Example",
  pronouns: null,
  howWeMet: null,
  notes: null,
  favorite: false,
  keepInTouchDays: null,
  lastContactAt: null,
  contactPoints: [],
  fields: [],
  groups: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

describe("merge choices", () => {
  it("lists only fields where both have different values", () => {
    const a = person({ firstName: "Ana", lastName: "Example", pronouns: "she/her", keepInTouchDays: 30 });
    const b = person({ displayName: "Anna", firstName: "Anna", lastName: "Example", howWeMet: "College", keepInTouchDays: 30 });
    expect(conflictingFields(a, b)).toEqual(["firstName", "displayName"]);
  });

  it("sends only the fields where the other person's value was chosen", () => {
    const winner = "01900000-0000-7000-8000-000000000001";
    const other = "01900000-0000-7000-8000-000000000002";
    expect(buildKeep(winner, { firstName: other, lastName: winner })).toEqual({ firstName: "other" });
    expect(buildKeep(winner, { lastName: winner })).toBeUndefined();
  });
});
