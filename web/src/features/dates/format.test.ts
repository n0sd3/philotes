import { describe, expect, it } from "vitest";
import { calendarWeeks, formatDay, formatInstant, formatMonth, formatMonthDay, shiftMonth, todayIn } from "./format";

describe("dates format helpers", () => {
  it("moves across year boundaries", () => {
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  });

  it("lays out a month in Sunday-first weeks", () => {
    const weeks = calendarWeeks("2027-02"); // Feb 1 2027 is a Monday; 28 days
    expect(weeks).toHaveLength(5);
    expect(weeks[0]).toEqual([null, "2027-02-01", "2027-02-02", "2027-02-03", "2027-02-04", "2027-02-05", "2027-02-06"]);
    expect(weeks[4]).toEqual(["2027-02-28", null, null, null, null, null, null]);
    expect(calendarWeeks("2026-02")).toHaveLength(4); // starts on a Sunday
  });

  it("formats calendar dates without shifting the day", () => {
    expect(formatDay("2026-03-01", "en", { dateStyle: "medium" })).toBe("Mar 1, 2026");
    expect(formatMonth("2026-03", "en")).toBe("March 2026");
  });

  it("formats February 29 without a year", () => {
    expect(formatMonthDay(2, 29, null, "en")).toBe("February 29");
    expect(formatMonth("2027-03", "pt-BR")).toBe("Março de 2027");
  });

  it("takes today and timestamps from the account timezone, not the browser's", () => {
    const now = new Date("2026-12-31T23:30:00Z");
    expect(todayIn("UTC", now)).toBe("2026-12-31");
    expect(todayIn("Asia/Tokyo", now)).toBe("2027-01-01");
    expect(todayIn("America/Sao_Paulo", new Date("2027-01-01T01:00:00Z"))).toBe("2026-12-31");
    expect(formatInstant("2026-12-31T23:30:00Z", "en", "Asia/Tokyo")).toBe("Jan 1, 2027");
    expect(formatInstant("2026-12-31T23:30:00Z", "en", "UTC")).toBe("Dec 31, 2026");
  });
});
