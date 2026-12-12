import { describe, expect, it } from "vitest";
import { photo, photoCounts } from "./driveFixtures";
import { durationText, groupByMonth, photoThumbUrl, scopeCount } from "./photoHelpers";

describe("groupByMonth", () => {
  it("groups by month in the account's zone and puts undated photos last", () => {
    const groups = groupByMonth(
      [photo({ id: "a", takenAt: "2027-03-20T12:00:00.000Z" }), photo({ id: "u", takenAt: null }), photo({ id: "b", takenAt: "2027-03-02T12:00:00.000Z" }), photo({ id: "c", takenAt: "2027-02-27T12:00:00.000Z" })],
      "en",
      "UTC",
    );
    expect(groups.map((g) => [g.label, g.items.map((p) => p.id)])).toEqual([
      ["March 2027", ["a", "b"]],
      ["February 2027", ["c"]],
      [null, ["u"]],
    ]);
  });
  it("uses the account's zone for the month boundary", () => {
    const late = photo({ takenAt: "2027-03-01T02:00:00.000Z" });
    expect(groupByMonth([late], "en", "America/Sao_Paulo")[0]?.label).toBe("February 2027");
  });
});

describe("small helpers", () => {
  it("formats durations", () => {
    expect([durationText(7_000), durationText(65_000), durationText(3_723_000)]).toEqual(["0:07", "1:05", "1:02:03"]);
  });
  it("counts what a view or an album holds, and says null while unknown", () => {
    expect(scopeCount(photoCounts(), { view: "videos" })).toBe(1);
    expect(scopeCount(photoCounts(), { album: "ALB-1" })).toBe(2);
    expect(scopeCount(undefined, { view: "all" })).toBeNull();
  });
  it("encodes ids in the byte routes", () => {
    expect(photoThumbUrl("a/b", "s")).toBe("/api/v1/apple/photos/a%2Fb/thumb?size=s");
  });
});
