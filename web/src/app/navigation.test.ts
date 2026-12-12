import { describe, expect, it } from "vitest";
import { isActivePath, NAV_ITEMS, topbarItems } from "./navigation";

describe("navigation", () => {
  it("fits the phone pill: four links plus More", () => {
    expect(NAV_ITEMS.filter((item) => item.shows.includes("pill")).map((item) => item.to)).toEqual(["/", "/conversations", "/people", "/calendar"]);
  });

  it("keeps the desktop bar to seven direct links plus More", () => {
    expect(NAV_ITEMS.filter((item) => item.shows.includes("topbar")).map((item) => item.to)).toEqual([
      "/",
      "/conversations",
      "/email",
      "/people",
      "/calendar",
      "/reminders",
      "/journal",
    ]);
  });

  it("between 900 and 1099px keeps four links and moves E-mail, Reminders and Journal into More", () => {
    const narrow = topbarItems(false);
    expect(narrow.links.map((item) => item.to)).toEqual(["/", "/conversations", "/people", "/calendar"]);
    expect(narrow.more.map((item) => item.to).slice(0, 3)).toEqual(["/email", "/reminders", "/journal"]);
    const wide = topbarItems(true);
    expect(wide.links.map((item) => item.to)).toEqual(NAV_ITEMS.filter((item) => item.shows.includes("topbar")).map((item) => item.to));
    expect(wide.more.map((item) => item.to)).not.toContain("/journal");
  });

  it("marks a link active on its page and the pages below it", () => {
    expect(isActivePath("/", "/")).toBe(true);
    expect(isActivePath("/people", "/")).toBe(false);
    expect(isActivePath("/people/123", "/people")).toBe(true);
    expect(isActivePath("/peoplex", "/people")).toBe(false);
  });
});
