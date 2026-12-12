import type { IcloudEvent } from "@philotes/shared";
import { describe, expect, it } from "vitest";
import { addDays, compareEvents, eventDays, eventsOnDay, eventTimeText, exclusiveEnd, joinDateTime, lastDayOf, monthBounds, splitDateTime, startTimeText } from "./events";

const CAL = "01900000-0000-7000-8000-0000000000c1";
const event = (over: Partial<IcloudEvent>): IcloudEvent => ({
  key: `${CAL}/a.ics/`,
  calendarId: CAL,
  resource: "YS5pY3M",
  title: "Lunch",
  location: null,
  allDay: false,
  start: "2027-03-10T15:00:00.000Z",
  end: "2027-03-10T16:00:00.000Z",
  startDate: null,
  endDate: null,
  firstDate: "2027-03-10",
  lastDate: "2027-03-10",
  recurring: false,
  recurrenceId: null,
  editable: true,
  ...over,
});
const allDay = (over: Partial<IcloudEvent>) => event({ allDay: true, start: null, end: null, startDate: "2027-03-10", endDate: "2027-03-11", ...over });

describe("date maths", () => {
  it("moves days across month and year ends, and a leap day", () => {
    expect(addDays("2027-12-31", 1)).toBe("2028-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(monthBounds("2028-02")).toEqual(["2028-02-01", "2028-02-29"]);
    expect(monthBounds("2027-12")).toEqual(["2027-12-01", "2027-12-31"]);
  });

  it("shows the last day of an all-day event and sends the exclusive end", () => {
    expect(lastDayOf("2027-03-11")).toBe("2027-03-10");
    expect(exclusiveEnd("2027-03-31")).toBe("2027-04-01");
  });

  it("joins and splits the date and time fields", () => {
    expect(joinDateTime("2027-03-10", "09:30")).toBe("2027-03-10T09:30");
    expect(splitDateTime("2027-03-10T09:30")).toEqual({ date: "2027-03-10", time: "09:30" });
    expect(splitDateTime(null)).toEqual({ date: "", time: "09:00" });
  });
});

describe("placing events on days", () => {
  it("puts a multi-day event on every day it touches, clamped to the month", () => {
    const trip = allDay({ firstDate: "2027-02-27", lastDate: "2027-03-02", startDate: "2027-02-27", endDate: "2027-03-03" });
    expect(eventDays([trip], "2027-03")).toEqual(["2027-03-01", "2027-03-02"]);
    expect(eventDays([trip], "2027-02")).toEqual(["2027-02-27", "2027-02-28"]);
    expect(eventsOnDay([trip], "2027-03-01")).toEqual([trip]);
    expect(eventsOnDay([trip], "2027-03-03")).toEqual([]);
  });

  it("orders a day: all-day first, then by start, then by title", () => {
    const late = event({ title: "B", start: "2027-03-10T20:00:00.000Z" });
    const early = event({ title: "A", start: "2027-03-10T08:00:00.000Z" });
    const whole = allDay({ title: "Z" });
    expect(eventsOnDay([late, early, whole], "2027-03-10").map((e) => e.title)).toEqual(["Z", "A", "B"]);
    expect(compareEvents(event({ title: "A" }), event({ title: "B" }))).toBeLessThan(0);
  });
});

describe("times in the account zone", () => {
  it("shows a start time in the zone given, not the runner's", () => {
    const e = event({});
    expect(startTimeText(e, "2027-03-10", "en", "America/Sao_Paulo")).toBe("12:00 PM");
    expect(startTimeText(e, "2027-03-10", "en", "Asia/Tokyo")).toBe("12:00 AM");
  });

  it("shows no time for all-day events or for the later days of a long event", () => {
    expect(startTimeText(allDay({}), "2027-03-10", "en", "UTC")).toBeNull();
    const overnight = event({ firstDate: "2027-03-10", lastDate: "2027-03-11" });
    expect(startTimeText(overnight, "2027-03-11", "en", "UTC")).toBeNull();
  });

  it("describes the time of an event as one line", () => {
    expect(eventTimeText(event({}), "en", "UTC", "All day")).toBe("3:00 PM – 4:00 PM");
    expect(eventTimeText(event({ end: "2027-03-10T15:00:00.000Z" }), "en", "UTC", "All day")).toBe("3:00 PM");
    expect(eventTimeText(allDay({}), "en", "UTC", "All day")).toBe("All day");
    expect(eventTimeText(allDay({ lastDate: "2027-03-12", endDate: "2027-03-13" }), "en", "UTC", "All day")).toBe("All day · Mar 10 – Mar 12");
    expect(eventTimeText(event({ end: "2027-03-11T01:00:00.000Z", lastDate: "2027-03-11" }), "en", "UTC", "All day")).toMatch(/Mar 10.*3:00 PM – Mar 11.*1:00 AM/);
  });
});
