import { describe, expect, it } from "vitest";
import {
  addMonthsClamped,
  daysBetween,
  monthBounds,
  nextOccurrence,
  nextReminderDue,
  occurrenceInMonth,
  reminderStepsInMonth,
  todayIn,
  yearsAt,
} from "./occurrence.js";

const birthday = (month: number, day: number, year: number | null = null) => ({ month, day, year, recurring: true });

describe("todayIn", () => {
  it("uses the account timezone, not the server's, near midnight", () => {
    const now = new Date("2026-12-31T23:30:00Z");
    expect(todayIn("UTC", now)).toBe("2026-12-31");
    expect(todayIn("Asia/Tokyo", now)).toBe("2027-01-01");
    expect(todayIn("America/Sao_Paulo", new Date("2027-01-01T02:00:00Z"))).toBe("2026-12-31");
  });
});

describe("nextOccurrence", () => {
  it("returns this year's date when not past, today included, otherwise next year's", () => {
    expect(nextOccurrence(birthday(3, 14), "2026-03-01")).toBe("2026-03-14");
    expect(nextOccurrence(birthday(3, 14), "2026-03-14")).toBe("2026-03-14");
    expect(nextOccurrence(birthday(3, 14), "2026-03-15")).toBe("2027-03-14");
  });

  it("crosses the year boundary from December to January", () => {
    expect(nextOccurrence(birthday(1, 2), "2026-12-30")).toBe("2027-01-02");
    expect(daysBetween("2026-12-30", "2027-01-02")).toBe(3);
  });

  it("puts February 29 on February 28 in non-leap years", () => {
    expect(nextOccurrence(birthday(2, 29), "2026-01-10")).toBe("2026-02-28");
    expect(nextOccurrence(birthday(2, 29), "2027-03-01")).toBe("2028-02-29");
    expect(yearsAt(birthday(2, 29, 2000), "2027-02-28")).toBe(27);
  });

  it("never occurs before the known year of a recurring date", () => {
    expect(nextOccurrence(birthday(6, 1, 2030), "2026-01-01")).toBe("2030-06-01");
    expect(occurrenceInMonth(birthday(6, 1, 2030), 2029, 6)).toBeNull();
    expect(occurrenceInMonth(birthday(6, 1, 2030), 2031, 6)).toBe("2031-06-01");
  });

  it("makes a one-off date occur once", () => {
    const once = { month: 5, day: 20, year: 2026, recurring: false };
    expect(nextOccurrence(once, "2026-05-20")).toBe("2026-05-20");
    expect(nextOccurrence(once, "2026-05-21")).toBeNull();
    expect(occurrenceInMonth(once, 2027, 5)).toBeNull();
    expect(yearsAt(once, "2026-05-20")).toBeNull();
  });
});

describe("reminder recurrence", () => {
  it("clamps monthly reminders on the 31st and returns to the 31st in longer months", () => {
    expect(addMonthsClamped("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsClamped("2028-01-31", 1)).toBe("2028-02-29");
    expect(nextReminderDue("2026-01-31", "monthly", "2026-02-28")).toBe("2026-03-31");
    expect(nextReminderDue("2026-01-31", "monthly", "2026-01-31")).toBe("2026-02-28");
  });

  it("moves to the first occurrence after today, even when done early or long overdue", () => {
    expect(nextReminderDue("2026-12-31", "monthly", "2026-12-10")).toBe("2027-01-31");
    expect(nextReminderDue("2026-01-05", "weekly", "2026-01-20")).toBe("2026-01-26");
    expect(nextReminderDue("2024-02-29", "yearly", "2025-06-01")).toBe("2026-02-28");
    expect(nextReminderDue("2024-02-29", "yearly", "2027-06-01")).toBe("2028-02-29");
  });

  it("returns to the anchor day after a short month instead of keeping the clamped day", () => {
    const feb = nextReminderDue("2027-01-31", "monthly", "2027-01-15", 31);
    expect(feb).toBe("2027-02-28");
    expect(nextReminderDue(feb, "monthly", "2027-01-15", 31)).toBe("2027-03-31");
    const yearly = ["2028-02-29"];
    for (let i = 0; i < 4; i++) yearly.push(nextReminderDue(yearly.at(-1)!, "yearly", "2028-01-01", 29));
    expect(yearly).toEqual(["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
  });

  it("lists the later occurrences of a recurring reminder inside a month", () => {
    const april = monthBounds("2027-04");
    expect(reminderStepsInMonth("2027-03-30", "weekly", 30, april)).toEqual(["2027-04-06", "2027-04-13", "2027-04-20", "2027-04-27"]);
    expect(reminderStepsInMonth("2027-04-01", "weekly", 1, april)).toEqual(["2027-04-08", "2027-04-15", "2027-04-22", "2027-04-29"]);
    expect(reminderStepsInMonth("2027-01-31", "monthly", 31, april)).toEqual(["2027-04-30"]);
    expect(reminderStepsInMonth("2027-02-28", "monthly", 31, monthBounds("2027-05"))).toEqual(["2027-05-31"]);
    expect(reminderStepsInMonth("2027-04-30", "monthly", 30, april)).toEqual([]);
    expect(reminderStepsInMonth("2028-02-29", "yearly", 29, monthBounds("2031-02"))).toEqual(["2031-02-28"]);
    expect(reminderStepsInMonth("2028-02-29", "yearly", 29, monthBounds("2032-02"))).toEqual(["2032-02-29"]);
    expect(reminderStepsInMonth("2028-02-29", "yearly", 29, monthBounds("2031-03"))).toEqual([]);
    expect(reminderStepsInMonth("2028-02-29", "monthly", 29, monthBounds("2028-01"))).toEqual([]);
  });

  it("gives the bounds of a month", () => {
    expect(monthBounds("2028-02")).toEqual({ year: 2028, month: 2, first: "2028-02-01", last: "2028-02-29" });
  });
});
