// The calendar against a real CalDAV server (Radicale): login, discovery, listing, the month view with time zones and
// recurrences, writes with etags, and what another client wrote surviving an edit. The server re-serialises what it
// stores, so these tests check values, not bytes (the byte-for-byte merge is proven in events.test.ts).
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { account, icloudAccounts } from "../db/schema.js";
import { DAV_PASSWORD, DAV_SERVER, davUser, icsOf } from "../test/dav.js";
import { useTestApp, type Inject } from "../test/helpers.js";
import { putResource } from "./caldav.js";
import { samePath } from "./paths.js";

const USER = "ana@example.com";
const ana = davUser(USER);
const ctx = useTestApp({ davDev: DAV_SERVER });
let owner: Inject;

beforeEach(async () => {
  await ana.clearHome();
  owner = (await ctx.signUpOwner()).inject;
  await ctx.db.update(account).set({ timezone: "Europe/Berlin" });
});

async function addAccount() {
  const res = await owner({ method: "POST", url: "/api/v1/icloud/accounts", payload: { provider: "dev", appleId: USER, password: DAV_PASSWORD } });
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as { id: string };
}

const calendars = async () => (await owner({ method: "GET", url: "/api/v1/icloud/calendars" })).json() as { items: Array<{ id: string; name: string; readOnly: boolean; isDefault: boolean }>; failures: unknown[] };
const month = async (m: string) => (await owner({ method: "GET", url: `/api/v1/icloud/events?month=${m}` })).json();
const rid = (name: string) => Buffer.from(name).toString("base64url");

describe("account", () => {
  it("logs in with discovery on both services, and a wrong password is refused without condemning the account", async () => {
    await ana.makeCalendar("Home");
    const { id } = await addAccount();
    const [row] = await ctx.db.select().from(icloudAccounts);
    // Radicale's well-known redirect, then the principal, then the home: the user's own collection.
    expect(samePath(row!.calendarHomeUrl, ana.home)).toBe(true);
    expect(samePath(row!.contactsHomeUrl, ana.home)).toBe(true);

    const wrong = await owner({ method: "PATCH", url: `/api/v1/icloud/accounts/${id}`, payload: { password: "wrong-password" } });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error).toMatchObject({ code: "ICLOUD_LOGIN_FAILED", details: { test: { caldav: { ok: false, code: "AUTH_FAILED" }, carddav: { ok: false, code: "AUTH_FAILED" } } } });
    expect((await ctx.db.select().from(icloudAccounts))[0]).toMatchObject({ status: "active", secret: row!.secret });
    const added = await owner({ method: "POST", url: "/api/v1/icloud/accounts", payload: { provider: "dev", appleId: "bob@example.com", password: "wrong-password" } });
    expect(added.json().error.code).toBe("ICLOUD_LOGIN_FAILED");
    expect(await ctx.db.$count(icloudAccounts)).toBe(1);
    expect((await owner({ method: "POST", url: `/api/v1/icloud/accounts/${id}/test` })).json()).toEqual({ caldav: { ok: true, code: null }, carddav: { ok: true, code: null } });
  });

  it("lists event calendars only, writable, with the first one as default", async () => {
    await ana.makeCalendar("Home");
    await ana.makeCalendar("Tasks", ["VTODO"]);
    await ana.makeCalendar("Work", ["VEVENT", "VTODO"]);
    await addAccount();
    const list = await calendars();
    expect(list.failures).toEqual([]);
    expect(list.items.map((c) => c.name).sort()).toEqual(["Home", "Work"]);
    expect(list.items.every((c) => !c.readOnly)).toBe(true);
    expect(list.items.filter((c) => c.isDefault)).toHaveLength(1);
  });
});

describe("events", () => {
  it("creates, reads back, updates with the right etag, refuses a stale one, and deletes", async () => {
    const slug = await ana.makeCalendar("Home");
    await addAccount();
    const [home] = (await calendars()).items;
    const uid = randomUUID();
    const created = await owner({
      method: "POST",
      url: `/api/v1/icloud/calendars/${home!.id}/events`,
      payload: { uid, title: "Dentist", location: "Clinic", notes: "Bring the card", allDay: false, start: "2026-07-10T09:00", end: "2026-07-10T10:00" },
    });
    expect(created.statusCode, created.body).toBe(201);
    const ref = created.json() as { calendarId: string; resource: string; etag: string };
    expect(ref.etag).toBeTruthy();
    const stored = (await ana.get(`${slug}/${uid}.ics`)).text;
    expect(stored).toContain("DTSTART;TZID=Europe/Berlin:20260710T090000");
    expect(stored).toContain("BEGIN:VTIMEZONE");

    // The retry of a create whose answer was lost: one resource, answered 200.
    const retry = await owner({ method: "POST", url: `/api/v1/icloud/calendars/${home!.id}/events`, payload: { uid, title: "Dentist", allDay: false, start: "2026-07-10T09:00", end: "2026-07-10T10:00" } });
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toMatchObject({ resource: ref.resource, etag: ref.etag });
    // Another event already at that name is never overwritten.
    const other = randomUUID();
    await ana.put(`${slug}/${other}.ics`, icsOf("BEGIN:VEVENT", "UID:not-the-same", "DTSTAMP:20260101T000000Z", "DTSTART:20260710T090000Z", "END:VEVENT"), "text/calendar");
    const clash = await owner({ method: "POST", url: `/api/v1/icloud/calendars/${home!.id}/events`, payload: { uid: other, title: "Mine", allDay: true, startDate: "2026-07-11", endDate: "2026-07-12" } });
    expect(clash.json().error).toMatchObject({ code: "ICLOUD_REFUSED", details: { status: 412 } });
    expect((await ana.get(`${slug}/${other}.ics`)).text).toContain("UID:not-the-same");
    await ana.remove(`${slug}/${other}.ics`);

    const url = `/api/v1/icloud/calendars/${ref.calendarId}/events/${ref.resource}`;
    expect((await owner({ method: "GET", url })).json()).toMatchObject({ etag: ref.etag, uid, title: "Dentist", location: "Clinic", notes: "Bring the card", start: "2026-07-10T09:00", end: "2026-07-10T10:00" });
    expect((await month("2026-07")).items).toEqual([expect.objectContaining({ title: "Dentist", start: "2026-07-10T07:00:00.000Z", firstDate: "2026-07-10", editable: true })]);

    const edit = { etag: ref.etag, title: "Dentist", location: null, allDay: false, start: "2026-07-10T15:00", end: "2026-07-10T16:00" };
    const edited = await owner({ method: "PATCH", url, payload: edit });
    expect(edited.statusCode, edited.body).toBe(200);
    const newEtag = (edited.json() as { etag: string }).etag;
    expect(newEtag).not.toBe(ref.etag);
    expect((await owner({ method: "GET", url })).json()).toMatchObject({ start: "2026-07-10T15:00", location: null, notes: "Bring the card" });

    // A stale etag: the route refuses before writing, and the server itself answers 412 to a stale If-Match.
    expect((await owner({ method: "PATCH", url, payload: edit })).json().error.code).toBe("ICLOUD_EVENT_CHANGED");
    const direct = await putResource(
      { provider: "dev", davDev: DAV_SERVER, fetch: globalThis.fetch, user: USER, password: DAV_PASSWORD },
      `${ana.home}${slug}/${uid}.ics`,
      stored,
      { ifMatch: ref.etag },
    );
    expect(direct.status).toBe(412);

    expect((await owner({ method: "DELETE", url: `${url}?etag=${encodeURIComponent(newEtag)}` })).statusCode).toBe(204);
    expect((await ana.get(`${slug}/${uid}.ics`)).status).toBe(404);
    expect((await owner({ method: "DELETE", url: `${url}?etag=${encodeURIComponent(newEtag)}` })).statusCode).toBe(204);
  });

  it("an all-day event and a timed event in another zone land on the right day and hour", async () => {
    const slug = await ana.makeCalendar("Home");
    await ana.put(`${slug}/allday.ics`, icsOf("BEGIN:VEVENT", "UID:allday", "DTSTAMP:20260101T000000Z", "SUMMARY:Holiday", "DTSTART;VALUE=DATE:20260714", "DTEND;VALUE=DATE:20260715", "END:VEVENT"), "text/calendar");
    await ana.put(
      `${slug}/ny.ics`,
      icsOf(
        "BEGIN:VEVENT",
        "UID:ny",
        "DTSTAMP:20260101T000000Z",
        "SUMMARY:Call New York",
        "DTSTART;TZID=America/New_York:20260714T200000",
        "DTEND;TZID=America/New_York:20260714T210000",
        "END:VEVENT",
      ),
      "text/calendar",
    );
    await addAccount();
    const items = (await month("2026-07")).items;
    expect(items).toEqual([
      expect.objectContaining({ title: "Holiday", allDay: true, startDate: "2026-07-14", endDate: "2026-07-15", firstDate: "2026-07-14", lastDate: "2026-07-14" }),
      // 20:00 in New York is 02:00 the next day in Berlin.
      expect.objectContaining({ title: "Call New York", start: "2026-07-15T00:00:00.000Z", firstDate: "2026-07-15", lastDate: "2026-07-15" }),
    ]);
  });

  it("a weekly event shows each instance of the month, and an EXDATE removes one", async () => {
    const slug = await ana.makeCalendar("Home");
    await ana.put(
      `${slug}/weekly.ics`,
      icsOf(
        "BEGIN:VEVENT",
        "UID:weekly",
        "DTSTAMP:20260101T000000Z",
        "SUMMARY:Choir",
        "DTSTART;TZID=Europe/Berlin:20260302T190000",
        "DTEND;TZID=Europe/Berlin:20260302T210000",
        "RRULE:FREQ=WEEKLY;BYDAY=MO",
        "EXDATE;TZID=Europe/Berlin:20260316T190000",
        "END:VEVENT",
      ),
      "text/calendar",
    );
    await addAccount();
    const items = (await month("2026-03")).items as Array<{ start: string; recurring: boolean }>;
    // 19:00 in Berlin across the change to summer time (29 March).
    expect(items.map((i) => i.start)).toEqual(["2026-03-02T18:00:00.000Z", "2026-03-09T18:00:00.000Z", "2026-03-23T18:00:00.000Z", "2026-03-30T17:00:00.000Z"]);
    expect(items.every((i) => i.recurring)).toBe(true);
  });

  it("an event from another client keeps its alarm and unknown property after an edit", async () => {
    const slug = await ana.makeCalendar("Home");
    const etag = await ana.put(
      `${slug}/other.ics`,
      icsOf(
        "BEGIN:VEVENT",
        "UID:other",
        "DTSTAMP:20260101T000000Z",
        "SUMMARY:Lunch",
        "DTSTART;TZID=Europe/Berlin:20260710T120000",
        "DTEND;TZID=Europe/Berlin:20260710T130000",
        "SEQUENCE:2",
        "X-OTHER-CLIENT-FLAG:keep-me",
        "CATEGORIES:Food",
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        "TRIGGER:-PT15M",
        "DESCRIPTION:Reminder",
        "END:VALARM",
        "END:VEVENT",
      ),
      "text/calendar",
    );
    await addAccount();
    const [home] = (await calendars()).items;
    const url = `/api/v1/icloud/calendars/${home!.id}/events/${rid("other.ics")}`;
    const series = (await owner({ method: "GET", url })).json();
    expect(series.etag).toBe(etag ?? series.etag);
    const edited = await owner({ method: "PATCH", url, payload: { etag: series.etag, title: "Lunch with Bob", allDay: false, start: "2026-07-10T12:00", end: "2026-07-10T13:00" } });
    expect(edited.statusCode, edited.body).toBe(200);
    const stored = (await ana.get(`${slug}/other.ics`)).text.replace(/\r\n[ \t]/g, "");
    expect(stored).toContain("SUMMARY:Lunch with Bob");
    expect(stored).toContain("X-OTHER-CLIENT-FLAG:keep-me");
    expect(stored).toContain("CATEGORIES:Food");
    expect(stored).toContain("SEQUENCE:3");
    expect(stored).toMatch(/BEGIN:VALARM[\s\S]*TRIGGER:-PT15M[\s\S]*END:VALARM/);
    expect(stored).toContain("DTSTART;TZID=Europe/Berlin:20260710T120000");
  });

  it("an invitation is shown, never written", async () => {
    const slug = await ana.makeCalendar("Home");
    await ana.put(
      `${slug}/invite.ics`,
      icsOf("BEGIN:VEVENT", "UID:invite", "DTSTAMP:20260101T000000Z", "SUMMARY:Review", "DTSTART:20260710T090000Z", "ORGANIZER:mailto:bob@example.com", "ATTENDEE:mailto:ana@example.com", "END:VEVENT"),
      "text/calendar",
    );
    await addAccount();
    const [home] = (await calendars()).items;
    expect((await month("2026-07")).items).toEqual([expect.objectContaining({ title: "Review", editable: false })]);
    const url = `/api/v1/icloud/calendars/${home!.id}/events/${rid("invite.ics")}`;
    const series = (await owner({ method: "GET", url })).json();
    expect(series).toMatchObject({ editable: false, readOnlyReason: "invitation" });
    const res = await owner({ method: "PATCH", url, payload: { etag: series.etag, title: "x", allDay: false, start: "2026-07-10T11:00", end: "2026-07-10T12:00" } });
    expect(res.json().error).toMatchObject({ code: "ICLOUD_EVENT_READ_ONLY", details: { reason: "invitation" } });
    expect((await ana.get(`${slug}/invite.ics`)).text).toContain("SUMMARY:Review");
  });

  it("a calendar that fails is an error in the answer, never an empty list", async () => {
    const slug = await ana.makeCalendar("Home");
    await ana.put(`${slug}/e.ics`, icsOf("BEGIN:VEVENT", "UID:e", "DTSTAMP:20260101T000000Z", "SUMMARY:x", "DTSTART:20260710T090000Z", "END:VEVENT"), "text/calendar");
    await addAccount();
    const [home] = (await calendars()).items;
    await ana.remove(`${slug}/`);
    const answer = await month("2026-07");
    expect(answer.items).toEqual([]);
    expect(answer.failures).toEqual([expect.objectContaining({ calendarId: home!.id, code: "ICLOUD_NOT_FOUND" })]);
  });
});
