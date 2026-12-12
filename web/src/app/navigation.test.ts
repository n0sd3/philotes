import { describe, expect, it } from "vitest";
import { isActivePath, NAV_ITEMS } from "./navigation";

describe("navigation", () => {
  it("fits the phone pill: four links plus More", () => {
    expect(NAV_ITEMS.filter((item) => item.shows.includes("pill")).map((item) => item.to)).toEqual(["/", "/people", "/calendar", "/journal"]);
  });

  it("marks a link active on its page and the pages below it", () => {
    expect(isActivePath("/", "/")).toBe(true);
    expect(isActivePath("/people", "/")).toBe(false);
    expect(isActivePath("/people/123", "/people")).toBe(true);
    expect(isActivePath("/peoplex", "/people")).toBe(false);
  });
});
