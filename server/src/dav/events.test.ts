import type { IcloudEventUpdateInput } from "@philotes/shared";
import { describe, expect, it } from "vitest";
import { foldLine } from "../modules/transfer/vcard-lines.js";
import { icloudEventCreateInputSchema } from "@philotes/shared";
import { buildEvent, instanceFields, mergeEdit, parseDuration, readOnlyReason, readResource, resourceInstances, seriesView, singleUid, type Window } from "./events.js";
import { parseICal, propertyOf, serializeICal, textOf, componentsOf } from "./ical.js";
import { ICLOUD_LIMITS } from "./providers.js";
import { DAY_MS, dayOf, expandDays, parseRule, parseUntil } from "./recurrence.js";
import { ianaZone, UTC_ZONE, wallToInstant, type Zone } from "./zones.js";

const BERLIN = ianaZone("Europe/Berlin")!;
const NEW_YORK = ianaZone("America/New_York")!;

const ics = (...lines: string[]) => `${["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Other//Client//EN", ...lines, "END:VCALENDAR"].map(foldLine).join("\r\n")}\r\n`;
const vevent = (...lines: string[]) => ["BEGIN:VEVENT", "DTSTAMP:20260101T000000Z", ...lines, "END:VEVENT"];

function month(text: string, zone: Zone): Window {
  const [y, m] = text.split("-").map(Number) as [number, number];
  const startDay = dayOf(y, m, 1);
  const endDay = dayOf(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1);
  return { start: wallToInstant(startDay * DAY_MS, zone), end: wallToInstant(endDay * DAY_MS, zone), startDay, endDay };
}

const instances = (text: string, m: string, zone: Zone) => {
  const found = resourceInstances(readResource("e.ics", '"1"', text), month(m, zone), zone);
  return { ...found, fields: found.instances.map((i) => instanceFields(i, zone)) };
};

describe("iCalendar lines", () => {
  it("folds at 75 octets without cutting a UTF-8 character, and reads back the same text", () => {
    const title = "Almoço com a Ana; café, pão e conversa\nnova linha ".repeat(6);
    const text = ics(...vevent("UID:a", `SUMMARY:${title.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n")}`, "DTSTART:20260310T120000Z"));
    for (const line of text.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    const root = parseICal(text);
    expect(textOf(propertyOf(componentsOf(root, "VEVENT")[0]!, "SUMMARY"))).toBe(title);
    expect(serializeICal(root)).toBe(text);
  });
});

describe("reading times", () => {
  it("a timed event in another zone lands on the right hour, and floating time is the account zone", () => {
    const text = ics(
      ...vevent("UID:ny", "SUMMARY:NY", "DTSTART;TZID=America/New_York:20260710T090000", "DTEND;TZID=America/New_York:20260710T100000"),
      ...vevent("UID:fl", "SUMMARY:Floating", "DTSTART:20260710T090000", "DTEND:20260710T093000"),
    );
    const { fields } = instances(text, "2026-07", BERLIN);
    expect(fields.find((f) => f.title === "NY")).toMatchObject({ start: "2026-07-10T13:00:00.000Z", end: "2026-07-10T14:00:00.000Z", firstDate: "2026-07-10" });
    expect(fields.find((f) => f.title === "Floating")).toMatchObject({ start: "2026-07-10T07:00:00.000Z" });
  });

  it("an all-day event keeps its exclusive end and touches its days only", () => {
    const text = ics(...vevent("UID:ad", "SUMMARY:Trip", "DTSTART;VALUE=DATE:20260330", "DTEND;VALUE=DATE:20260402"));
    const { fields } = instances(text, "2026-04", BERLIN);
    expect(fields).toEqual([
      expect.objectContaining({ allDay: true, start: null, startDate: "2026-03-30", endDate: "2026-04-02", firstDate: "2026-03-30", lastDate: "2026-04-01" }),
    ]);
  });

  it("a timed event ending at midnight does not touch the next day", () => {
    const text = ics(...vevent("UID:m", "DTSTART;TZID=Europe/Berlin:20260310T220000", "DTEND;TZID=Europe/Berlin:20260311T000000"));
    expect(instances(text, "2026-03", BERLIN).fields[0]).toMatchObject({ firstDate: "2026-03-10", lastDate: "2026-03-10" });
  });

  it("DST in the owner's zone: a gap moves forward, a repeated hour takes the first", () => {
    const text = ics(
      ...vevent("UID:gap", "SUMMARY:gap", "DTSTART;TZID=Europe/Berlin:20260329T023000"),
      ...vevent("UID:twice", "SUMMARY:twice", "DTSTART;TZID=Europe/Berlin:20261025T023000"),
    );
    expect(instances(text, "2026-03", BERLIN).fields.find((f) => f.title === "gap")!.start).toBe("2026-03-29T01:30:00.000Z");
    expect(instances(text, "2026-10", BERLIN).fields.find((f) => f.title === "twice")!.start).toBe("2026-10-25T00:30:00.000Z");
  });

  it("a weekly event keeps its wall time across DST", () => {
    const text = ics(...vevent("UID:w", "DTSTART;TZID=Europe/Berlin:20260316T090000", "DTEND;TZID=Europe/Berlin:20260316T100000", "RRULE:FREQ=WEEKLY;COUNT=3"));
    expect(instances(text, "2026-03", BERLIN).fields.map((f) => f.start)).toEqual(["2026-03-16T08:00:00.000Z", "2026-03-23T08:00:00.000Z", "2026-03-30T07:00:00.000Z"]);
  });

  it("a TZID that is not IANA is read from the resource's own VTIMEZONE", () => {
    const text = ics(
      "BEGIN:VTIMEZONE",
      "TZID:Eastern Custom",
      "BEGIN:STANDARD",
      "DTSTART:19701101T020000",
      "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU",
      "TZOFFSETFROM:-0400",
      "TZOFFSETTO:-0500",
      "END:STANDARD",
      "BEGIN:DAYLIGHT",
      "DTSTART:19700308T020000",
      "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU",
      "TZOFFSETFROM:-0500",
      "TZOFFSETTO:-0400",
      "END:DAYLIGHT",
      "END:VTIMEZONE",
      ...vevent("UID:c", "DTSTART;TZID=Eastern Custom:20260115T090000", "DTEND;TZID=Eastern Custom:20260115T100000"),
      ...vevent("UID:d", "DTSTART;TZID=Eastern Custom:20260715T090000"),
    );
    expect(instances(text, "2026-01", UTC_ZONE).fields[0]!.start).toBe("2026-01-15T14:00:00.000Z");
    expect(instances(text, "2026-07", UTC_ZONE).fields[0]!.start).toBe("2026-07-15T13:00:00.000Z");
  });
});

describe("recurrence", () => {
  it("EXDATE removes one instance, an override moves another, a cancelled override hides one", () => {
    const text = ics(
      ...vevent(
        "UID:s",
        "SUMMARY:Weekly",
        "DTSTART;TZID=America/New_York:20260601T090000",
        "DTEND;TZID=America/New_York:20260601T100000",
        "RRULE:FREQ=WEEKLY;BYDAY=MO",
        "EXDATE;TZID=America/New_York:20260608T090000",
      ),
      ...vevent("UID:s", "SUMMARY:Moved", "RECURRENCE-ID;TZID=America/New_York:20260615T090000", "DTSTART;TZID=America/New_York:20260616T110000", "DTEND;TZID=America/New_York:20260616T120000"),
      ...vevent("UID:s", "STATUS:CANCELLED", "RECURRENCE-ID;TZID=America/New_York:20260622T090000", "DTSTART;TZID=America/New_York:20260622T090000"),
    );
    const { fields } = instances(text, "2026-06", NEW_YORK);
    expect(fields.map((f) => [f.title, f.start, f.recurrenceId])).toEqual([
      ["Weekly", "2026-06-01T13:00:00.000Z", "2026-06-01T13:00:00.000Z"],
      ["Weekly", "2026-06-29T13:00:00.000Z", "2026-06-29T13:00:00.000Z"],
      ["Moved", "2026-06-16T15:00:00.000Z", "2026-06-15T13:00:00.000Z"],
    ]);
  });

  it("an override is shown where it lies even when its original start is outside the window", () => {
    const text = ics(
      ...vevent("UID:o", "DTSTART;VALUE=DATE:20260530", "RRULE:FREQ=YEARLY"),
      ...vevent("UID:o", "SUMMARY:Later", "RECURRENCE-ID;VALUE=DATE:20260530", "DTSTART;VALUE=DATE:20260602"),
    );
    expect(instances(text, "2026-06", UTC_ZONE).fields.map((f) => [f.title, f.startDate])).toEqual([["Later", "2026-06-02"]]);
  });

  it.each([
    ["the last weekday of the month", "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1", dayOf(2026, 1, 30), [dayOf(2026, 1, 30), dayOf(2026, 2, 27), dayOf(2026, 3, 31)]],
    ["every 2 weeks on Mon and Wed", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE", dayOf(2026, 1, 5), [dayOf(2026, 1, 5), dayOf(2026, 1, 7), dayOf(2026, 1, 19)]],
    ["the first Sunday of May", "FREQ=YEARLY;BYMONTH=5;BYDAY=1SU", dayOf(2026, 5, 3), [dayOf(2026, 5, 3), dayOf(2027, 5, 2), dayOf(2028, 5, 7)]],
    ["the 31st, skipping short months", "FREQ=MONTHLY;BYMONTHDAY=31", dayOf(2026, 1, 31), [dayOf(2026, 1, 31), dayOf(2026, 3, 31), dayOf(2026, 5, 31)]],
  ])("expands %s", (_name, text, start, first3) => {
    const rule = parseRule(text)!;
    expect(rule).not.toBeNull();
    expect(expandDays(rule, start, { untilDay: null, horizonDay: start + 1200, maxSteps: 50_000 }).days.slice(0, 3)).toEqual(first3);
  });

  it("a rule outside the subset goes to unplaced once, with master values", () => {
    const text = ics(...vevent("UID:u", "SUMMARY:Odd", "DTSTART:20260105T090000Z", "RRULE:FREQ=YEARLY;BYWEEKNO=2"));
    const found = instances(text, "2026-01", UTC_ZONE);
    expect(found.instances).toHaveLength(0);
    expect(found.unplaced.map((i) => instanceFields(i, UTC_ZONE))).toEqual([expect.objectContaining({ title: "Odd", recurrenceId: null, recurring: true })]);
  });

  it("a UTC UNTIL is compared in the wall time of the series' zone", () => {
    // 09:00 in Berlin on 23 March is 08:00Z: an UNTIL of exactly that instant keeps the instance.
    const text = ics(...vevent("UID:u", "DTSTART;TZID=Europe/Berlin:20260302T090000", "RRULE:FREQ=WEEKLY;UNTIL=20260323T080000Z"));
    expect(instances(text, "2026-03", BERLIN).fields.map((f) => f.start)).toEqual(["2026-03-02T08:00:00.000Z", "2026-03-09T08:00:00.000Z", "2026-03-16T08:00:00.000Z", "2026-03-23T08:00:00.000Z"]);
  });

  it("RDATE adds instances; a series past the instance cap goes to unplaced", () => {
    const text = ics(...vevent("UID:r", "SUMMARY:R", "DTSTART;VALUE=DATE:20260601", "RDATE;VALUE=DATE:20260610,20260620"));
    expect(instances(text, "2026-06", UTC_ZONE).fields.map((f) => f.startDate)).toEqual(["2026-06-01", "2026-06-10", "2026-06-20"]);
    const max = ICLOUD_LIMITS.seriesInstancesMax;
    ICLOUD_LIMITS.seriesInstancesMax = 5;
    try {
      const daily = instances(ics(...vevent("UID:d", "SUMMARY:Daily", "DTSTART;VALUE=DATE:20260601", "RRULE:FREQ=DAILY")), "2026-06", UTC_ZONE);
      expect(daily.instances).toEqual([]);
      expect(daily.unplaced.map((i) => instanceFields(i, UTC_ZONE).title)).toEqual(["Daily"]);
    } finally {
      ICLOUD_LIMITS.seriesInstancesMax = max;
    }
  });

  it("COUNT counts EXDATEs too", () => {
    const text = ics(...vevent("UID:c", "DTSTART;VALUE=DATE:20260601", "RRULE:FREQ=DAILY;COUNT=3", "EXDATE;VALUE=DATE:20260602"));
    expect(instances(text, "2026-06", UTC_ZONE).fields.map((f) => f.startDate)).toEqual(["2026-06-01", "2026-06-03"]);
  });
});

describe("guards and the series", () => {
  it("an event with attendees is an invitation and stays read-only", () => {
    const res = readResource("i.ics", '"1"', ics(...vevent("UID:i", "DTSTART:20260601T090000Z", "ORGANIZER:mailto:bob@example.com")));
    expect(readOnlyReason(res, false)).toBe("invitation");
    expect(readOnlyReason(res, true)).toBe("calendar_read_only");
    expect(readOnlyReason(readResource("x.ics", null, ics(...vevent("UID:x", "DTSTART:20260601T090000Z"))), false)).toBe("unsupported");
    const big = ics(...vevent("UID:big", "DTSTART:20260601T090000Z", `DESCRIPTION:${"x".repeat(ICLOUD_LIMITS.eventMaxBytes)}`));
    expect(readOnlyReason(readResource("big.ics", '"1"', big), false)).toBe("unsupported");
    expect(readOnlyReason(readResource("x.ics", '"1"', ics(...vevent("UID:x", "DTSTART:20260601T090000Z"), ...vevent("UID:y", "DTSTART:20260601T090000Z"))), false)).toBe(
      "unsupported",
    );
  });

  it("a simple rule maps to the form; any other is kept as custom", () => {
    const simple = seriesView(readResource("a.ics", '"1"', ics(...vevent("UID:a", "DTSTART;VALUE=DATE:20260601", "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20260701"))), UTC_ZONE)!;
    expect(simple).toMatchObject({ repeat: { frequency: "weekly", weekdays: ["MO", "WE"], ends: { type: "until", date: "2026-07-01" } }, repeatCustom: false });
    const custom = seriesView(readResource("b.ics", '"1"', ics(...vevent("UID:b", "DTSTART;VALUE=DATE:20260601", "RRULE:FREQ=WEEKLY;INTERVAL=2"))), UTC_ZONE)!;
    expect(custom).toMatchObject({ repeat: null, repeatCustom: true });
  });
});

describe("writing", () => {
  const uid = "8c7e9a5e-3b8e-4a0e-9f7e-1d2c3b4a5f60";
  const now = Date.UTC(2026, 5, 1, 12);

  it("a new timed event carries the account TZID and a VTIMEZONE before the VEVENT", () => {
    const text = buildEvent({ uid, title: "Lunch", allDay: false, start: "2026-07-10T12:00", end: "2026-07-10T13:00", location: null, notes: null, repeat: null }, "Europe/Berlin", now);
    expect(text).toContain("PRODID:-//Philotes//Philotes//EN\r\n");
    expect(text).toContain("DTSTART;TZID=Europe/Berlin:20260710T120000\r\n");
    expect(text.indexOf("BEGIN:VTIMEZONE")).toBeLessThan(text.indexOf("BEGIN:VEVENT"));
    const { fields } = instances(text, "2026-07", BERLIN);
    expect(fields[0]).toMatchObject({ title: "Lunch", start: "2026-07-10T10:00:00.000Z" });
  });

  it("a UTC account writes the Z form; an all-day event writes dates; a timed UNTIL is 23:59:59 local in UTC", () => {
    expect(buildEvent({ uid, title: "x", allDay: false, start: "2026-07-10T12:00", end: "2026-07-10T13:00" }, "UTC", now)).toContain("DTSTART:20260710T120000Z\r\n");
    const allDay = buildEvent({ uid, title: "x", allDay: true, startDate: "2026-07-10", endDate: "2026-07-11", repeat: { frequency: "yearly", ends: { type: "never" } } }, "Europe/Berlin", now);
    expect(allDay).toContain("DTSTART;VALUE=DATE:20260710\r\n");
    expect(allDay).not.toContain("VTIMEZONE");
    const timed = buildEvent(
      { uid, title: "x", allDay: false, start: "2026-07-10T12:00", end: "2026-07-10T13:00", repeat: { frequency: "daily", ends: { type: "until", date: "2026-07-20" } } },
      "Europe/Berlin",
      now,
    );
    expect(timed).toContain("RRULE:FREQ=DAILY;UNTIL=20260720T215959Z\r\n");
  });

  const edited: IcloudEventUpdateInput = { etag: '"1"', title: "Dentist (moved)", allDay: false, start: "2026-07-10T09:00", end: "2026-07-10T10:00" };

  it("an edit changes only its lines: alarms, unknown properties and the rest stay byte for byte", () => {
    const long = `X-OTHER-CLIENT;X-PARAM="a;b":${"keep me exactly as I am, ".repeat(5)}`;
    const original = ics(
      "BEGIN:VTIMEZONE",
      "TZID:Europe/Berlin",
      "X-ZONE-NOTE:kept",
      "END:VTIMEZONE",
      "BEGIN:VEVENT",
      "UID:keep",
      "DTSTAMP:20250101T000000Z",
      "SUMMARY:Dentist",
      "DTSTART;TZID=Europe/Berlin:20260710T090000",
      "DTEND;TZID=Europe/Berlin:20260710T100000",
      "SEQUENCE:4",
      "CATEGORIES:Health,Personal",
      long,
      "x-lower-case:odd but kept",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "TRIGGER:-PT15M",
      "DESCRIPTION:Reminder",
      "END:VALARM",
      "END:VEVENT",
      "BEGIN:X-UNKNOWN",
      "FOO:bar",
      "END:X-UNKNOWN",
    );
    const out = mergeEdit(readResource("keep.ics", '"1"', original), edited, BERLIN, now);
    // LAST-MODIFIED is new: it goes before the first sub-component (the VALARM).
    const expectedWithLastModified = original
      .replace("SUMMARY:Dentist\r\n", "SUMMARY:Dentist (moved)\r\n")
      .replace("SEQUENCE:4\r\n", "SEQUENCE:5\r\n")
      .replace("DTSTAMP:20250101T000000Z\r\n", "DTSTAMP:20260601T120000Z\r\n")
      .replace("BEGIN:VALARM\r\n", "LAST-MODIFIED:20260601T120000Z\r\nBEGIN:VALARM\r\n");
    expect(out).toBe(expectedWithLastModified);
  });

  it("a changed location drops Apple's structured location; a removed note drops the alternate description", () => {
    const original = ics(
      ...vevent(
        "UID:l",
        "SUMMARY:Dentist",
        "DTSTART;TZID=Europe/Berlin:20260710T090000",
        "DTEND;TZID=Europe/Berlin:20260710T100000",
        "LOCATION:Old place",
        'X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-TITLE="Old place":geo:52.5,13.4',
        "DESCRIPTION:old",
        "X-ALT-DESC;FMTTYPE=text/html:<b>old</b>",
      ),
    );
    const out = mergeEdit(readResource("l.ics", '"1"', original), { ...edited, title: "Dentist", location: "New place", notes: null }, BERLIN, now);
    expect(out).toContain("LOCATION:New place\r\n");
    expect(out).not.toContain("X-APPLE-STRUCTURED-LOCATION");
    expect(out).not.toContain("DESCRIPTION");
    expect(out).not.toContain("X-ALT-DESC");
    // Absent location and notes keep what is there.
    const kept = mergeEdit(readResource("l.ics", '"1"', original), { etag: '"1"', title: "Dentist", allDay: false, start: "2026-07-10T09:00", end: "2026-07-10T10:00" }, BERLIN, now);
    expect(kept).toContain("X-APPLE-STRUCTURED-LOCATION");
    expect(kept).toContain("X-ALT-DESC");
  });

  it("unchanged times keep a floating event floating; new times are written in the account zone with a VTIMEZONE", () => {
    const original = ics(...vevent("UID:f", "SUMMARY:F", "DTSTART:20260710T090000", "DURATION:PT1H"));
    const same = mergeEdit(readResource("f.ics", '"1"', original), { ...edited, title: "G" }, BERLIN, now);
    expect(same).toContain("DTSTART:20260710T090000\r\n");
    expect(same).toContain("DURATION:PT1H\r\n");
    const moved = mergeEdit(readResource("f.ics", '"1"', original), { ...edited, start: "2026-07-11T09:00", end: "2026-07-11T10:00" }, BERLIN, now);
    expect(moved).toContain("DTSTART;TZID=Europe/Berlin:20260711T090000\r\n");
    expect(moved).not.toContain("DURATION");
    expect(moved.indexOf("BEGIN:VTIMEZONE")).toBeLessThan(moved.indexOf("BEGIN:VEVENT"));
  });

  it("a series with exceptions refuses new times or a new rule, but takes a new title", () => {
    const original = ics(
      ...vevent("UID:e", "SUMMARY:S", "DTSTART;TZID=Europe/Berlin:20260710T090000", "DTEND;TZID=Europe/Berlin:20260710T100000", "RRULE:FREQ=WEEKLY", "EXDATE;TZID=Europe/Berlin:20260717T090000"),
    );
    const res = () => readResource("e.ics", '"1"', original);
    expect(() => mergeEdit(res(), { ...edited, start: "2026-07-10T10:00", end: "2026-07-10T11:00" }, BERLIN, now)).toThrow(expect.objectContaining({ code: "ICLOUD_SERIES_HAS_EXCEPTIONS" }));
    expect(() => mergeEdit(res(), { ...edited, repeat: null }, BERLIN, now)).toThrow(expect.objectContaining({ code: "ICLOUD_SERIES_HAS_EXCEPTIONS" }));
    const out = mergeEdit(res(), { ...edited, title: "Renamed" }, BERLIN, now);
    expect(out).toContain("SUMMARY:Renamed\r\n");
    expect(out).toContain("EXDATE;TZID=Europe/Berlin:20260717T090000\r\n");
  });
});

describe("resources Philotes must not write (hostile or malformed)", () => {
  const timed = ["DTSTART;TZID=Europe/Berlin:20260710T090000", "DTEND;TZID=Europe/Berlin:20260710T100000"];

  it("events without a UID, or two masters of one UID, are read-only and never one DELETE away", () => {
    const noUid = readResource("n.ics", '"1"', ics(...vevent("SUMMARY:A", ...timed), ...vevent("SUMMARY:B", ...timed)));
    expect(readOnlyReason(noUid, false)).toBe("unsupported");
    expect(singleUid(noUid)).toBe(false);
    const twoMasters = readResource("m.ics", '"1"', ics(...vevent("UID:x", "SUMMARY:A", ...timed), ...vevent("UID:x", "SUMMARY:B", ...timed)));
    expect(readOnlyReason(twoMasters, false)).toBe("unsupported");
    expect(singleUid(twoMasters)).toBe(false);
    // They are still shown.
    expect(resourceInstances(noUid, month("2026-07", BERLIN), BERLIN).instances).toHaveLength(2);
    // One master with its override stays what it was.
    const series = readResource("s.ics", '"1"', ics(...vevent("UID:s", "RRULE:FREQ=DAILY", ...timed), ...vevent("UID:s", "RECURRENCE-ID;TZID=Europe/Berlin:20260711T090000", ...timed)));
    expect(readOnlyReason(series, false)).toBeNull();
    expect(singleUid(series)).toBe(true);
  });

  it("a second VCALENDAR after the first is shown but never written: the write would drop it", () => {
    const text = `${ics(...vevent("UID:a", "SUMMARY:First", ...timed))}${ics(...vevent("UID:b", "SUMMARY:Second", ...timed))}`;
    const res = readResource("t.ics", '"1"', text);
    expect(res.root).not.toBeNull();
    expect(readOnlyReason(res, false)).toBe("unsupported");
    expect(singleUid(res)).toBe(false);
    expect(resourceInstances(res, month("2026-07", BERLIN), BERLIN).instances).toHaveLength(1);
    // Blank lines after END are not content.
    expect(readOnlyReason(readResource("t.ics", '"1"', `${ics(...vevent("UID:a", ...timed))}\r\n\r\n`), false)).toBeNull();
  });

  it("a DURATION that is huge is an unreadable event, not an exception and not an event without length", () => {
    expect(parseDuration("PT1H30M")).toBe(90 * 60_000);
    expect(parseDuration(`P${"9".repeat(400)}D`)).toBeNull();
    expect(parseDuration("P9999999D")).toBeNull();
    const res = readResource("d.ics", '"1"', ics(...vevent("UID:d", "DTSTART:20260710T090000Z", "DURATION:P99999999999999999999D")));
    const found = resourceInstances(res, month("2026-07", BERLIN), BERLIN);
    expect(found.instances).toEqual([]);
    expect(found.skipped).toBe(1);
    expect(readOnlyReason(res, false)).toBe("unsupported");
  });

  it("an hour, minute or second out of range is refused, never carried into the next day", () => {
    expect(parseUntil("20260131T250000Z")).toBeNull();
    expect(parseUntil("20260131T006000Z")).toBeNull();
    expect(parseUntil("20260131T000060Z")).toBeNull();
    expect(parseUntil("20260131T235959Z")).toMatchObject({ kind: "utc" });
    const res = readResource("h.ics", '"1"', ics(...vevent("UID:h", "DTSTART:20260131T250000Z", "DTEND:20260131T260000Z")));
    expect(resourceInstances(res, month("2026-02", UTC_ZONE), UTC_ZONE).instances).toEqual([]);
  });

  it("the form's own text is no edit: the same notes (even with other line breaks) keep DESCRIPTION and X-ALT-DESC", () => {
    const original = ics(...vevent("UID:n", "SUMMARY:S", ...timed, "LOCATION:Clinic", "X-APPLE-STRUCTURED-LOCATION;VALUE=URI:geo:1,2", "DESCRIPTION: first\\nsecond ", "X-ALT-DESC;FMTTYPE=text/html:<b>x</b>"));
    const input = { etag: '"1"', title: "S", allDay: false as const, start: "2026-07-10T09:00", end: "2026-07-10T10:00", location: "Clinic", notes: "first\r\nsecond" };
    const out = mergeEdit(readResource("n.ics", '"1"', original), input, BERLIN, Date.UTC(2026, 5, 1));
    expect(out).toContain("DESCRIPTION: first\\nsecond \r\n");
    expect(out).toContain("X-ALT-DESC");
    expect(out).toContain("X-APPLE-STRUCTURED-LOCATION");
  });

  it("a timed date that does not exist is refused by the input schema, not moved to March", () => {
    const base = { uid: "8c7e9a5e-3b8e-4a0e-9f7e-1d2c3b4a5f60", title: "x", allDay: false };
    const parse = (start: string, end: string) => icloudEventCreateInputSchema.safeParse({ ...base, start, end }).success;
    expect(parse("2026-02-29T10:00", "2026-02-29T11:00")).toBe(false);
    expect(parse("2026-04-31T10:00", "2026-05-01T11:00")).toBe(false);
    expect(parse("2028-02-29T10:00", "2028-02-29T11:00")).toBe(true);
  });
});
