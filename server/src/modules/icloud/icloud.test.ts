// iCloud routes against an in-memory DAV stub (no network): accounts and the gate, calendars, events with etags,
// and the contacts import. The protocol itself is tested against a real server in the *.dav.test.ts files.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groups, icloudAccounts, icloudCalendars, icloudContactLinks, people, personGroups } from "../../db/schema.js";
import { transferPreviewLimit } from "@philotes/shared";
import { ICLOUD_LIMITS } from "../../dav/providers.js";
import { MAIL_LIMITS } from "../../mail/providers.js";
import { DAV_DEV, STUB_APPLE_ID, STUB_PASSWORD, stubDav, stubState } from "../../test/davStubs.js";
import { buildApp } from "../../app.js";
import { authedInject, TEST_APP_OPTIONS, useTestApp, type Inject } from "../../test/helpers.js";

const stub = stubDav();
const ctx = useTestApp({ davDev: DAV_DEV, davFetch: stub.fetch });
const ID = "01900000-0000-7000-8000-000000000000";
const UID = "8c7e9a5e-3b8e-4a0e-9f7e-1d2c3b4a5f60";

let owner: Inject;
let cookie = "";
const bodies: string[] = [];
const call: Inject = async (options) => {
  const res = await owner(options);
  bodies.push(res.body);
  return res;
};
let logged: string[] = [];

beforeEach(async () => {
  Object.assign(stub.state, stubState());
  ({ inject: owner, cookie } = await ctx.signUpOwner());
  logged = [];
  for (const level of ["warn", "info", "debug", "error"] as const) {
    vi.spyOn(ctx.app.log, level).mockImplementation(((...args: unknown[]) => {
      if (args.some((a) => typeof a === "string" && a.startsWith("icloud:"))) logged.push(JSON.stringify(args));
    }) as never);
  }
});

// No answer carries the password or the sealed secret; no log line carries the Apple ID, a URL, a path or a title.
afterEach(async () => {
  const secrets = (await ctx.db.select({ secret: icloudAccounts.secret }).from(icloudAccounts)).map((r) => r.secret);
  for (const body of bodies.splice(0)) for (const secret of [STUB_PASSWORD, "wrong-password", "new-password-1", ...secrets]) expect(body).not.toContain(secret);
  for (const line of logged) {
    expect(line).not.toContain(STUB_APPLE_ID);
    expect(line).not.toContain(STUB_PASSWORD);
    expect(line).not.toMatch(/http|dav\.stub|\/cal\/|\/card\/|Dentist|Ana Silva/);
  }
  // Contacts are only ever read.
  expect(stub.state.hits.filter((h) => h.path.startsWith("/card") && !["PROPFIND", "REPORT"].includes(h.method))).toEqual([]);
  vi.restoreAllMocks();
});

async function addAccount() {
  const res = await call({ method: "POST", url: "/api/v1/icloud/accounts", payload: { provider: "dev", appleId: " Ana@Example.com ", password: STUB_PASSWORD } });
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as { id: string };
}

const calendars = async () => (await call({ method: "GET", url: "/api/v1/icloud/calendars" })).json() as { items: Array<{ id: string; accountId: string; name: string; readOnly: boolean; isDefault: boolean; shown: boolean }>; failures: unknown[] };

const ics = (...lines: string[]) => `${["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Other//Client//EN", ...lines, "END:VCALENDAR"].join("\r\n")}\r\n`;

describe("accounts", () => {
  it("adds an account after testing both services, lower-cases the Apple ID and never returns the secret", async () => {
    const created = await addAccount();
    expect(created).toMatchObject({ provider: "dev", appleId: "ana@example.com", status: "active", lastErrorCode: null });
    expect(Object.keys(created).sort()).toEqual(["appleId", "createdAt", "id", "lastErrorCode", "provider", "status", "updatedAt"]);
    const [row] = await ctx.db.select().from(icloudAccounts);
    expect(row!.secret).not.toContain(STUB_PASSWORD);
    expect(row).toMatchObject({ calendarHomeUrl: "http://dav.stub/cal/", contactsHomeUrl: "http://dav.stub/card/" });
    const list = await call({ method: "GET", url: "/api/v1/icloud/accounts" });
    expect(list.json()).toMatchObject({ items: [{ appleId: "ana@example.com" }], providers: ["icloud", "dev"] });
    // The listing came with the login test: the first writable calendar is the default.
    expect((await ctx.db.select().from(icloudCalendars)).map((c) => [c.name, c.isDefault, c.color])).toEqual([["Home", true, "#ff2968"]]);
  });

  it("a wrong password is 400 ICLOUD_LOGIN_FAILED with both results, nothing saved and nothing condemned", async () => {
    const res = await call({ method: "POST", url: "/api/v1/icloud/accounts", payload: { provider: "dev", appleId: STUB_APPLE_ID, password: "wrong-password" } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatchObject({ code: "ICLOUD_LOGIN_FAILED", details: { test: { caldav: { ok: false, code: "AUTH_FAILED" }, carddav: { ok: false, code: "AUTH_FAILED" } } } });
    expect(await ctx.db.$count(icloudAccounts)).toBe(0);
  });

  it("the same Apple ID twice is 409; a provider the installation does not offer is 400", async () => {
    await addAccount();
    const again = await call({ method: "POST", url: "/api/v1/icloud/accounts", payload: { provider: "dev", appleId: STUB_APPLE_ID, password: STUB_PASSWORD } });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("ICLOUD_ACCOUNT_EXISTS");

    // Without DAV_DEV_URL the dev provider is not offered, and its accounts cannot reach anything.
    const app = await buildApp({ ...TEST_APP_OPTIONS, db: ctx.db, dataDir: ctx.dataDir, davFetch: stub.fetch });
    try {
      const inject = authedInject(app, cookie);
      expect((await inject({ method: "GET", url: "/api/v1/icloud/accounts" })).json().providers).toEqual(["icloud"]);
      const refused = await inject({ method: "POST", url: "/api/v1/icloud/accounts", payload: { provider: "dev", appleId: "bob@example.com", password: STUB_PASSWORD } });
      expect(refused.statusCode).toBe(400);
      expect(refused.json().error.code).toBe("VALIDATION_ERROR");
      const failures = (await inject({ method: "GET", url: "/api/v1/icloud/calendars" })).json().failures;
      expect(failures).toEqual([expect.objectContaining({ code: "ICLOUD_PROVIDER_UNAVAILABLE" })]);
    } finally {
      await app.close();
    }
  });

  it("a new password is tested first, then replaces the secret and clears the error", async () => {
    const { id } = await addAccount();
    await ctx.db.update(icloudAccounts).set({ status: "auth_error", lastErrorCode: "AUTH_FAILED" });
    stub.state.password = "new-password-1";
    const bad = await call({ method: "PATCH", url: `/api/v1/icloud/accounts/${id}`, payload: { password: STUB_PASSWORD } });
    expect(bad.json().error.code).toBe("ICLOUD_LOGIN_FAILED");
    const good = await call({ method: "PATCH", url: `/api/v1/icloud/accounts/${id}`, payload: { password: "new-password-1" } });
    expect(good.json()).toMatchObject({ status: "active", lastErrorCode: null });
  });

  it("test heals an auth_error account whose stored password works again; an unreadable secret is SECRET_UNREADABLE", async () => {
    const { id } = await addAccount();
    await ctx.db.update(icloudAccounts).set({ status: "auth_error", lastErrorCode: "AUTH_FAILED" });
    const test = await call({ method: "POST", url: `/api/v1/icloud/accounts/${id}/test` });
    expect(test.json()).toEqual({ caldav: { ok: true, code: null }, carddav: { ok: true, code: null } });
    expect((await ctx.db.select().from(icloudAccounts))[0]).toMatchObject({ status: "active", lastErrorCode: null });

    await ctx.db.update(icloudAccounts).set({ secret: "not-a-sealed-secret" });
    const broken = await call({ method: "POST", url: `/api/v1/icloud/accounts/${id}/test` });
    expect(broken.statusCode).toBe(409);
    expect(broken.json().error).toMatchObject({ code: "ICLOUD_ACCOUNT_AUTH_ERROR", details: { lastErrorCode: "SECRET_UNREADABLE" } });
    expect((await ctx.db.select().from(icloudAccounts))[0]!.status).toBe("auth_error");
  });

  it("removing the account that owned the default hands it to another writable calendar", async () => {
    const { id } = await addAccount();
    const [other] = await ctx.db.insert(icloudAccounts).values({ provider: "dev", appleId: "b@example.com", secret: "sealed-ZQ9-b", calendarHomeUrl: "http://dav.stub/cal2/", contactsHomeUrl: "http://dav.stub/card2/" }).returning();
    await ctx.db.insert(icloudCalendars).values({ accountId: other!.id, url: "http://dav.stub/cal2/b/", name: "B", readOnly: false, position: 0 });
    expect((await ctx.db.select().from(icloudCalendars).where(eq(icloudCalendars.isDefault, true))).map((c) => c.name)).toEqual(["Home"]);
    expect((await call({ method: "DELETE", url: `/api/v1/icloud/accounts/${id}` })).statusCode).toBe(204);
    expect((await ctx.db.select().from(icloudCalendars).where(eq(icloudCalendars.isDefault, true))).map((c) => c.name)).toEqual(["B"]);
  });

  it("removing an account removes its calendars and links, never the people", async () => {
    const { id } = await addAccount();
    const removed = await call({ method: "DELETE", url: `/api/v1/icloud/accounts/${id}` });
    expect(removed.statusCode).toBe(204);
    expect(await ctx.db.$count(icloudCalendars)).toBe(0);
    expect((await call({ method: "DELETE", url: `/api/v1/icloud/accounts/${id}` })).statusCode).toBe(404);
    expect((await call({ method: "DELETE", url: "/api/v1/icloud/accounts/not-an-id" })).statusCode).toBe(404);
  });
});

describe("the auth gate", () => {
  const span = MAIL_LIMITS.authConfirmSpanMs;
  afterEach(() => {
    MAIL_LIMITS.authConfirmSpanMs = span;
  });

  it("a refusal is not condemned until confirmed; then the account answers without contacting Apple", async () => {
    stub.state.calendars.set("work", { name: "Work", resources: new Map() });
    await addAccount();
    stub.state.refuseAll = true;
    const first = await call({ method: "GET", url: "/api/v1/icloud/events?month=2026-07" });
    expect(first.json().failures).toEqual([
      expect.objectContaining({ code: "ICLOUD_UNAVAILABLE", failure: "AUTH_FAILED" }),
      expect.objectContaining({ code: "ICLOUD_UNAVAILABLE", failure: "AUTH_FAILED" }),
    ]);
    expect((await ctx.db.select().from(icloudAccounts))[0]!.status).toBe("active");

    MAIL_LIMITS.authConfirmSpanMs = 0;
    const [account] = await ctx.db.select().from(icloudAccounts);
    const target = `/api/v1/icloud/calendars/${(await ctx.db.select().from(icloudCalendars))[0]!.id}/events/${Buffer.from("x.ics").toString("base64url")}`;
    // Both calendars of the month view counted once: this is the second refusal, not the third.
    await call({ method: "GET", url: target });
    expect((await ctx.db.select().from(icloudAccounts))[0]!.status).toBe("active");
    const confirmed = await call({ method: "GET", url: target });
    expect(confirmed.statusCode).toBe(409);
    expect(confirmed.json().error.code).toBe("ICLOUD_AUTH_FAILED");
    expect((await ctx.db.select().from(icloudAccounts))[0]).toMatchObject({ id: account!.id, status: "auth_error", lastErrorCode: "AUTH_FAILED" });

    const hits = stub.state.hits.length;
    const after = await call({ method: "GET", url: target });
    expect(after.json().error).toMatchObject({ code: "ICLOUD_ACCOUNT_AUTH_ERROR", details: { lastErrorCode: "AUTH_FAILED" } });
    expect(stub.state.hits.length).toBe(hits);
  });

  it("one calendar refused while its sibling is accepted never condemns the password", async () => {
    stub.state.calendars.set("work", { name: "Work", resources: new Map() });
    await addAccount();
    MAIL_LIMITS.authConfirmSpanMs = 0;
    stub.state.refuseAll = true;
    // Two earlier refusals (each request counts once).
    await call({ method: "GET", url: "/api/v1/icloud/events?month=2026-06" });
    await call({ method: "GET", url: "/api/v1/icloud/events?month=2026-06" });
    stub.state.refuseAll = false;
    stub.state.refuseCalendars.add("home");
    const month = (await call({ method: "GET", url: "/api/v1/icloud/events?month=2026-07" })).json();
    expect(month.failures).toEqual([expect.objectContaining({ code: "ICLOUD_UNAVAILABLE", failure: "AUTH_FAILED" })]);
    expect((await ctx.db.select().from(icloudAccounts))[0]).toMatchObject({ status: "active", lastErrorCode: null });
    // The accepted sibling cleared the streak: it takes three more requests, refused everywhere, to condemn.
    stub.state.refuseAll = true;
    for (const m of ["2026-08", "2026-09"]) {
      const codes = (await call({ method: "GET", url: `/api/v1/icloud/events?month=${m}` })).json().failures.map((f: { code: string }) => f.code);
      expect(codes).toEqual(["ICLOUD_UNAVAILABLE", "ICLOUD_UNAVAILABLE"]);
      expect((await ctx.db.select().from(icloudAccounts))[0]!.status).toBe("active");
    }
    const last = (await call({ method: "GET", url: "/api/v1/icloud/events?month=2026-10" })).json();
    expect(last.failures.map((f: { code: string }) => f.code)).toEqual(["ICLOUD_AUTH_FAILED", "ICLOUD_AUTH_FAILED"]);
    expect((await ctx.db.select().from(icloudAccounts))[0]!.status).toBe("auth_error");
  });

  it("a password changed between the refusals is never marked", async () => {
    const { id } = await addAccount();
    MAIL_LIMITS.authConfirmSpanMs = 0;
    stub.state.refuseAll = true;
    const target = `/api/v1/icloud/calendars/${(await ctx.db.select().from(icloudCalendars))[0]!.id}/events/${Buffer.from("x.ics").toString("base64url")}`;
    await call({ method: "GET", url: target });
    await call({ method: "GET", url: target });
    stub.state.refuseAll = false;
    await call({ method: "PATCH", url: `/api/v1/icloud/accounts/${id}`, payload: { password: STUB_PASSWORD } });
    stub.state.refuseAll = true;
    const third = await call({ method: "GET", url: target });
    expect(third.json().error).toMatchObject({ code: "ICLOUD_UNAVAILABLE", details: { code: "AUTH_FAILED" } });
    expect((await ctx.db.select().from(icloudAccounts))[0]!.status).toBe("active");
  });
});

describe("calendars", () => {
  it("a cut listing keeps stored rows; a complete one drops calendars that are gone", async () => {
    stub.state.calendars.set("work", { name: "Work", resources: new Map() });
    await addAccount();
    expect((await calendars()).items.map((c) => c.name)).toEqual(["Home", "Work"]);
    stub.state.calendars.delete("work");
    stub.state.calendarsCut = true;
    // The memo spares iCloud for 5 minutes; a new app forgets it.
    ctx.app.dav.calendarsListedAt.clear();
    expect((await calendars()).items.map((c) => c.name)).toEqual(["Home", "Work"]);
    stub.state.calendarsCut = false;
    ctx.app.dav.calendarsListedAt.clear();
    expect((await calendars()).items.map((c) => c.name)).toEqual(["Home"]);
  });

  it("task lists are left out; a read-only calendar cannot be the default, and a default that became read-only loses it", async () => {
    stub.state.calendars.set("tasks", { name: "Tasks", components: ["VTODO"], resources: new Map() });
    stub.state.calendars.set("shared", { name: "Shared", readOnly: true, resources: new Map() });
    stub.state.calendars.set("work", { name: "Work", resources: new Map() });
    await addAccount();
    const list = await calendars();
    expect(list.items.map((c) => [c.name, c.readOnly, c.isDefault])).toEqual([
      ["Home", false, true],
      ["Shared", true, false],
      ["Work", false, false],
    ]);
    const shared = list.items.find((c) => c.name === "Shared")!;
    const refused = await call({ method: "PATCH", url: `/api/v1/icloud/calendars/${shared.id}`, payload: { isDefault: true } });
    expect(refused.json().error.code).toBe("ICLOUD_CALENDAR_READ_ONLY");
    const work = list.items.find((c) => c.name === "Work")!;
    expect((await call({ method: "PATCH", url: `/api/v1/icloud/calendars/${work.id}`, payload: { isDefault: true, shown: false } })).json()).toMatchObject({ isDefault: true, shown: false });

    stub.state.calendars.get("work")!.readOnly = true;
    ctx.app.dav.calendarsListedAt.clear();
    expect((await calendars()).items.map((c) => [c.name, c.isDefault])).toEqual([
      ["Home", true],
      ["Shared", false],
      ["Work", false],
    ]);
  });
});

describe("events", () => {
  it("no account: an empty month without any request", async () => {
    const res = await call({ method: "GET", url: "/api/v1/icloud/events?month=2026-07" });
    expect(res.json()).toEqual({ month: "2026-07", items: [], unplaced: [], failures: [] });
    expect(stub.state.hits).toEqual([]);
    expect((await call({ method: "GET", url: "/api/v1/icloud/events?month=2026-13" })).statusCode).toBe(400);
  });

  it("creates, reads, edits with the etag it saw, and deletes", async () => {
    await addAccount();
    const [home] = (await calendars()).items;
    const created = await call({
      method: "POST",
      url: `/api/v1/icloud/calendars/${home!.id}/events`,
      payload: { uid: UID, title: "Dentist", allDay: false, start: "2026-07-10T09:00", end: "2026-07-10T10:00", location: "Clinic" },
    });
    expect(created.statusCode, created.body).toBe(201);
    const ref = created.json() as { calendarId: string; resource: string; etag: string };
    expect(Buffer.from(ref.resource, "base64url").toString()).toBe(`${UID}.ics`);

    // The retry of a create whose answer was lost finds its own event.
    const retry = await call({ method: "POST", url: `/api/v1/icloud/calendars/${home!.id}/events`, payload: { uid: UID, title: "Dentist", allDay: false, start: "2026-07-10T09:00", end: "2026-07-10T10:00" } });
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toEqual(ref);

    const month = await call({ method: "GET", url: "/api/v1/icloud/events?month=2026-07" });
    expect(month.json().items).toEqual([expect.objectContaining({ title: "Dentist", location: "Clinic", start: "2026-07-10T09:00:00.000Z", editable: true, firstDate: "2026-07-10" })]);

    const url = `/api/v1/icloud/calendars/${ref.calendarId}/events/${ref.resource}`;
    const series = await call({ method: "GET", url });
    expect(series.json()).toMatchObject({ etag: ref.etag, uid: UID, title: "Dentist", start: "2026-07-10T09:00", editable: true, readOnlyReason: null });

    const edit = { etag: ref.etag, title: "Dentist again", allDay: false, start: "2026-07-11T09:00", end: "2026-07-11T10:00" };
    const edited = await call({ method: "PATCH", url, payload: edit });
    expect(edited.statusCode, edited.body).toBe(200);

    const puts = stub.state.hits.filter((h) => h.method === "PUT").length;
    const stale = await call({ method: "PATCH", url, payload: edit });
    expect(stale.json().error.code).toBe("ICLOUD_EVENT_CHANGED");
    expect(stub.state.hits.filter((h) => h.method === "PUT").length).toBe(puts);

    const after = await call({ method: "GET", url: "/api/v1/icloud/events?month=2026-07" });
    expect(after.json().items.map((i: { title: string; firstDate: string }) => [i.title, i.firstDate])).toEqual([["Dentist again", "2026-07-11"]]);

    expect((await call({ method: "DELETE", url: `${url}?etag=${encodeURIComponent(ref.etag)}` })).json().error.code).toBe("ICLOUD_EVENT_CHANGED");
    const newEtag = (edited.json() as { etag: string }).etag;
    expect((await call({ method: "DELETE", url: `${url}?etag=${encodeURIComponent(newEtag)}` })).statusCode).toBe(204);
    expect((await call({ method: "DELETE", url: `${url}?etag=${encodeURIComponent(newEtag)}` })).statusCode).toBe(204);
    expect((await call({ method: "GET", url })).json().error).toMatchObject({ code: "ICLOUD_NOT_FOUND", details: { what: "event" } });
  });

  it("another file at the name is never overwritten; a malformed resource is 404", async () => {
    await addAccount();
    const [home] = (await calendars()).items;
    stub.putEvent("home", `${UID}.ics`, ics("BEGIN:VEVENT", "UID:someone-else", "DTSTART:20260710T090000Z", "END:VEVENT"));
    const res = await call({ method: "POST", url: `/api/v1/icloud/calendars/${home!.id}/events`, payload: { uid: UID, title: "x", allDay: true, startDate: "2026-07-10", endDate: "2026-07-11" } });
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toMatchObject({ code: "ICLOUD_REFUSED", details: { status: 412 } });
    for (const bad of ["Li4", "not*base64", Buffer.from("a/b").toString("base64url")]) {
      expect((await call({ method: "GET", url: `/api/v1/icloud/calendars/${home!.id}/events/${bad}` })).statusCode).toBe(404);
    }
    expect((await call({ method: "GET", url: `/api/v1/icloud/calendars/${ID}/events/eA` })).statusCode).toBe(404);
  });

  it("an invitation is shown but never written; a calendar that is gone is a part failure", async () => {
    stub.state.calendars.set("work", { name: "Work", resources: new Map() });
    await addAccount();
    const etag = stub.putEvent("home", "inv.ics", ics("BEGIN:VEVENT", "UID:inv", "SUMMARY:Meeting", "DTSTART:20260710T090000Z", "ORGANIZER:mailto:bob@example.com", "END:VEVENT"));
    const items = (await calendars()).items;
    const month = (await call({ method: "GET", url: "/api/v1/icloud/events?month=2026-07" })).json();
    expect(month.items).toEqual([expect.objectContaining({ title: "Meeting", editable: false })]);
    const url = `/api/v1/icloud/calendars/${items[0]!.id}/events/${Buffer.from("inv.ics").toString("base64url")}`;
    expect((await call({ method: "GET", url })).json()).toMatchObject({ editable: false, readOnlyReason: "invitation" });
    const res = await call({ method: "PATCH", url, payload: { etag, title: "x", allDay: false, start: "2026-07-10T09:00", end: "2026-07-10T10:00" } });
    expect(res.json().error).toMatchObject({ code: "ICLOUD_EVENT_READ_ONLY", details: { reason: "invitation" } });
    expect((await call({ method: "DELETE", url: `${url}?etag=${encodeURIComponent(etag)}` })).json().error.code).toBe("ICLOUD_EVENT_READ_ONLY");
    expect(stub.state.hits.filter((h) => h.method !== "GET" && h.path.endsWith("inv.ics"))).toEqual([]);

    stub.state.missing.add("work");
    const failed = (await call({ method: "GET", url: "/api/v1/icloud/events?month=2026-08" })).json();
    expect(failed.failures).toEqual([{ accountId: items[0]!.accountId, calendarId: items[1]!.id, code: "ICLOUD_NOT_FOUND", failure: null }]);
  });
});

describe("resources that must stay read-only", () => {
  const timed = ["DTSTART:20260710T090000Z", "DTEND:20260710T100000Z"];
  const target = async (name: string, data: string) => {
    await addAccount();
    const [home] = (await calendars()).items;
    const etag = stub.putEvent("home", name, data);
    return { url: `/api/v1/icloud/calendars/${home!.id}/events/${Buffer.from(name).toString("base64url")}`, etag };
  };
  const writes = () => stub.state.hits.filter((h) => h.method === "PUT" || h.method === "DELETE");

  it("two events without a UID are shown, but neither can be edited or deleted (the DELETE would take both)", async () => {
    const { url, etag } = await target("nouid.ics", ics("BEGIN:VEVENT", "SUMMARY:A", ...timed, "END:VEVENT", "BEGIN:VEVENT", "SUMMARY:B", ...timed, "END:VEVENT"));
    const month = (await call({ method: "GET", url: "/api/v1/icloud/events?month=2026-07" })).json();
    expect(month.failures).toEqual([]);
    expect(month.items.map((i: { title: string; editable: boolean; key: string }) => [i.title, i.editable]).sort()).toEqual([["A", false], ["B", false]]);
    expect(new Set(month.items.map((i: { key: string }) => i.key)).size).toBe(2);
    const del = await call({ method: "DELETE", url: `${url}?etag=${encodeURIComponent(etag)}` });
    expect(del.json().error).toMatchObject({ code: "ICLOUD_EVENT_READ_ONLY", details: { reason: "unsupported" } });
    const patch = await call({ method: "PATCH", url, payload: { etag, title: "x", allDay: false, start: "2026-07-10T09:00", end: "2026-07-10T10:00" } });
    expect(patch.json().error).toMatchObject({ code: "ICLOUD_EVENT_READ_ONLY", details: { reason: "unsupported" } });
    expect(writes()).toEqual([]);
  });

  it("a second calendar object after the first is shown and never rewritten", async () => {
    const both = `${ics("BEGIN:VEVENT", "UID:a", "SUMMARY:First", ...timed, "END:VEVENT")}${ics("BEGIN:VEVENT", "UID:b", "SUMMARY:Second", ...timed, "END:VEVENT")}`;
    const { url, etag } = await target("two-objects.ics", both);
    const month = (await call({ method: "GET", url: "/api/v1/icloud/events?month=2026-07" })).json();
    expect(month.items).toEqual([expect.objectContaining({ title: "First", editable: false })]);
    expect((await call({ method: "GET", url })).json()).toMatchObject({ editable: false, readOnlyReason: "unsupported" });
    const patch = await call({ method: "PATCH", url, payload: { etag, title: "x", allDay: false, start: "2026-07-10T09:00", end: "2026-07-10T10:00" } });
    expect(patch.json().error).toMatchObject({ code: "ICLOUD_EVENT_READ_ONLY", details: { reason: "unsupported" } });
    expect((await call({ method: "DELETE", url: `${url}?etag=${encodeURIComponent(etag)}` })).json().error.code).toBe("ICLOUD_EVENT_READ_ONLY");
    expect(writes()).toEqual([]);
  });

  it("a hostile DURATION costs one event, not the month", async () => {
    await addAccount();
    stub.putEvent("home", "bad.ics", ics("BEGIN:VEVENT", "UID:bad", "SUMMARY:Bad", "DTSTART:20260710T090000Z", `DURATION:P${"9".repeat(60)}D`, "END:VEVENT"));
    stub.putEvent("home", "ok.ics", ics("BEGIN:VEVENT", "UID:ok", "SUMMARY:Fine", ...timed, "END:VEVENT"));
    const res = await call({ method: "GET", url: "/api/v1/icloud/events?month=2026-07" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ items: [expect.objectContaining({ title: "Fine" })], failures: [] });
  });
});

describe("writes against a racing server", () => {
  const series = async () => {
    await addAccount();
    const [home] = (await calendars()).items;
    const etag = stub.putEvent("home", "e.ics", ics("BEGIN:VEVENT", "UID:e", "SUMMARY:Dentist", "DTSTART:20260710T090000Z", "DTEND:20260710T100000Z", "END:VEVENT"));
    return { url: `/api/v1/icloud/calendars/${home!.id}/events/${Buffer.from("e.ics").toString("base64url")}`, etag, home: home! };
  };
  const edit = (etag: string) => ({ etag, title: "Dentist", allDay: false, start: "2026-07-10T10:00", end: "2026-07-10T11:00" });

  it("a PUT answered 412 is a conflict, never retried", async () => {
    const { url, etag } = await series();
    stub.state.nextPutStatus = 412;
    expect((await call({ method: "PATCH", url, payload: edit(etag) })).json().error.code).toBe("ICLOUD_EVENT_CHANGED");
    expect(stub.state.hits.filter((h) => h.method === "PUT")).toHaveLength(1);
    stub.state.nextPutStatus = 507;
    expect((await call({ method: "PATCH", url, payload: edit(etag) })).json().error).toMatchObject({ code: "ICLOUD_REFUSED", details: { status: 507 } });
  });

  it("a PUT without an ETag reads it with PROPFIND, never with If-Match: *", async () => {
    const { url, etag, home } = await series();
    stub.state.putWithoutEtag = true;
    const edited = await call({ method: "PATCH", url, payload: edit(etag) });
    expect(edited.statusCode, edited.body).toBe(200);
    expect(edited.json().etag).toBe(stub.state.calendars.get("home")!.resources.get("e.ics")!.etag);
    const created = await call({ method: "POST", url: `/api/v1/icloud/calendars/${home.id}/events`, payload: { uid: UID, title: "x", allDay: true, startDate: "2026-07-10", endDate: "2026-07-11" } });
    expect(created.json().etag).toBe(stub.state.calendars.get("home")!.resources.get(`${UID}.ics`)!.etag);
    const writes = stub.state.hits.filter((h) => h.method === "PUT");
    expect(writes.map((h) => [h.headers["if-match"], h.headers["if-none-match"]])).toEqual([
      [etag, undefined],
      [undefined, "*"],
    ]);
    expect(stub.state.hits.filter((h) => h.method === "PROPFIND" && h.headers.depth === "0" && h.path.startsWith("/cal/home/"))).toHaveLength(2);
  });

  it("a resource holding two events is never deleted", async () => {
    await addAccount();
    const [home] = (await calendars()).items;
    const etag = stub.putEvent("home", "two.ics", ics("BEGIN:VEVENT", "UID:a", "DTSTART:20260710T090000Z", "END:VEVENT", "BEGIN:VEVENT", "UID:b", "DTSTART:20260711T090000Z", "END:VEVENT"));
    const url = `/api/v1/icloud/calendars/${home!.id}/events/${Buffer.from("two.ics").toString("base64url")}`;
    const res = await call({ method: "DELETE", url: `${url}?etag=${encodeURIComponent(etag)}` });
    expect(res.json().error).toMatchObject({ code: "ICLOUD_EVENT_READ_ONLY", details: { reason: "unsupported" } });
    expect(stub.state.hits.filter((h) => h.method === "DELETE")).toEqual([]);
  });
});

describe("contacts", () => {
  const card = (uid: string, name: string, ...lines: string[]) =>
    ["BEGIN:VCARD", "VERSION:3.0", `UID:${uid}`, `N:${name.split(" ")[1] ?? ""};${name.split(" ")[0]};;;`, `FN:${name}`, ...lines, "END:VCARD", ""].join("\r\n");

  const preview = async (id: string) => {
    const res = await call({ method: "POST", url: `/api/v1/icloud/accounts/${id}/contacts/preview` });
    expect(res.statusCode, res.body).toBe(200);
    return res.json();
  };
  const apply = (id: string, payload: Record<string, unknown>) => call({ method: "POST", url: `/api/v1/icloud/accounts/${id}/contacts/import`, payload });

  it("imports new cards with their groups, then offers only new ones and reports changed and removed ones", async () => {
    const { id } = await addAccount();
    stub.putCard("ana.vcf", card("A-1", "Ana Silva", "TEL:+1 555 0100"));
    stub.putCard("bruno.vcf", card("B-2", "Bruno Costa", "EMAIL:bruno@example.com"));
    stub.putCard("family.vcf", ["BEGIN:VCARD", "VERSION:3.0", "X-ADDRESSBOOKSERVER-KIND:group", "FN:Family", "N:Family;;;;", "X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:A-1", "END:VCARD", ""].join("\r\n"));

    const first = await preview(id);
    expect(first.counts).toMatchObject({ cards: 3, new: 2, duplicates: 0, changed: 0, removed: 0 });
    expect(first.groupsToCreate).toEqual(["Family"]);
    expect(await ctx.db.$count(people)).toBe(0);

    const result = await apply(id, { token: first.token });
    expect(result.json()).toMatchObject({ created: { people: 2, groups: 1 }, linked: 0, ignored: 0 });
    const [family] = await ctx.db.select().from(groups).where(eq(groups.name, "Family"));
    const members = await ctx.db.select({ name: people.displayName }).from(personGroups).innerJoin(people, eq(people.id, personGroups.personId)).where(eq(personGroups.groupId, family!.id));
    expect(members.map((m) => m.name)).toEqual(["Ana Silva"]);
    expect((await apply(id, { token: first.token })).json().error.code).toBe("ICLOUD_IMPORT_EXPIRED");

    stub.putCard("ana.vcf", card("A-1", "Ana Silva", "TEL:+1 555 0199"));
    stub.putCard("carla.vcf", card("C-3", "Carla Dias"));
    stub.state.cards.delete("bruno.vcf");
    const second = await preview(id);
    expect(second.counts).toMatchObject({ new: 1, changed: 1, removed: 1, unchanged: 0 });
    expect(second.people.map((p: { displayName: string }) => p.displayName)).toEqual(["Carla Dias"]);
    expect(second.changed).toEqual([{ person: expect.objectContaining({ displayName: "Ana Silva" }), fields: ["phone"] }]);
    expect(second.removed).toEqual([{ person: expect.objectContaining({ displayName: "Bruno Costa" }) }]);

    const acknowledged = await apply(id, { token: second.token, ignore: [second.people[0].position] });
    expect(acknowledged.json()).toMatchObject({ created: { people: 0 }, ignored: 1, changedAcknowledged: 1, removedAcknowledged: 1 });
    // Nothing of the people changed, and nothing is offered again.
    expect(await ctx.db.$count(people)).toBe(2);
    const third = await preview(id);
    expect(third.counts).toMatchObject({ new: 0, changed: 0, removed: 0, ignored: 1, unchanged: 1 });
  });

  it("a cut listing reports nothing as removed", async () => {
    const { id } = await addAccount();
    stub.putCard("ana.vcf", card("A-1", "Ana Silva"));
    await apply(id, { token: (await preview(id)).token });
    stub.state.cardsCut = true;
    expect(await preview(id)).toMatchObject({ complete: false, counts: { removed: 0 } });
  });

  it("a duplicate links to the person he already has and creates nobody; a merge moves the link to the survivor", async () => {
    const { id } = await addAccount();
    const ana = (await call({ method: "POST", url: "/api/v1/people", payload: { firstName: "Ana", lastName: "Silva", contactPoints: [{ kind: "email", value: "ana@example.com" }] } })).json();
    stub.putCard("ana.vcf", card("A-1", "Ana Silva", "EMAIL:ana@example.com"));
    const first = await preview(id);
    expect(first.people[0].duplicateOf).toMatchObject({ id: ana.id });
    expect((await apply(id, { token: first.token, duplicates: "link" })).json()).toMatchObject({ created: { people: 0 }, linked: 1 });
    expect((await ctx.db.select().from(icloudContactLinks))[0]!.personId).toBe(ana.id);

    const other = (await call({ method: "POST", url: "/api/v1/people", payload: { firstName: "Ana", lastName: "S." } })).json();
    const merged = await call({ method: "POST", url: `/api/v1/people/${other.id}/merge`, payload: { otherId: ana.id } });
    expect(merged.statusCode, merged.body).toBe(200);
    expect((await ctx.db.select().from(icloudContactLinks))[0]!.personId).toBe(other.id);
  });
  it("a card over the size limit is rejected as too large, never fetched", async () => {
    const limit = ICLOUD_LIMITS.cardMaxBytes;
    ICLOUD_LIMITS.cardMaxBytes = 300;
    try {
      const { id } = await addAccount();
      stub.putCard("ana.vcf", card("A-1", "Ana Silva"));
      stub.putCard("big.vcf", card("B-2", "Bruno Costa", `NOTE:${"x".repeat(400)}`));
      const result = await preview(id);
      expect(result.counts).toMatchObject({ new: 1, rejected: 1 });
      expect(result.rejected).toEqual([{ position: 2, reason: "too_large" }]);
      const fetched = stub.state.hits.filter((h) => h.method === "REPORT").length;
      expect(fetched).toBe(1);
    } finally {
      ICLOUD_LIMITS.cardMaxBytes = limit;
    }
  });

  it("a duplicate whose person is gone: a merge follows to the survivor, the trash expires the preview, nothing is created", async () => {
    const { id } = await addAccount();
    const person = async (name: string, email: string) => (await call({ method: "POST", url: "/api/v1/people", payload: { firstName: name, lastName: "Silva", contactPoints: [{ kind: "email", value: email }] } })).json();
    const ana = await person("Ana", "ana@example.com");
    stub.putCard("ana.vcf", card("A-1", "Ana Silva", "EMAIL:ana@example.com"));
    const first = await preview(id);
    expect(first.people[0].duplicateOf).toMatchObject({ id: ana.id });
    const survivor = (await call({ method: "POST", url: "/api/v1/people", payload: { firstName: "Ana", lastName: "S." } })).json();
    expect((await call({ method: "POST", url: `/api/v1/people/${survivor.id}/merge`, payload: { otherId: ana.id } })).statusCode).toBe(200);
    expect((await apply(id, { token: first.token, duplicates: "link" })).json()).toMatchObject({ created: { people: 0 }, linked: 1 });
    expect((await ctx.db.select().from(icloudContactLinks))[0]!.personId).toBe(survivor.id);

    const bea = await person("Bea", "bea@example.com");
    stub.putCard("bea.vcf", card("B-1", "Bea Silva", "EMAIL:bea@example.com"));
    const second = await preview(id);
    expect(second.people[0].duplicateOf).toMatchObject({ id: bea.id });
    expect((await call({ method: "DELETE", url: `/api/v1/people/${bea.id}` })).statusCode).toBe(204);
    const peopleBefore = await ctx.db.$count(people);
    const stale = await apply(id, { token: second.token, duplicates: "link" });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe("ICLOUD_IMPORT_EXPIRED");
    expect(await ctx.db.$count(people)).toBe(peopleBefore);
    expect(await ctx.db.$count(icloudContactLinks)).toBe(1);
  });

  it("past the cap the apply acts only on the rows the preview listed; the others come back in the next preview", async () => {
    const { id } = await addAccount();
    const cap = transferPreviewLimit;
    for (let i = 1; i <= cap + 3; i++) stub.putCard(`c${String(i).padStart(4, "0")}.vcf`, card(`U-${i}`, `Person${i} Family${i}`));
    const first = await preview(id);
    expect(first.counts).toMatchObject({ cards: cap + 3, new: cap + 3 });
    expect(first.people).toHaveLength(cap);
    // 501 was never offered: asking to ignore it must not remember it.
    const done = (await apply(id, { token: first.token, ignore: [cap + 1] })).json();
    expect(done).toMatchObject({ created: { people: cap }, linked: 0, ignored: 0 });
    expect(await ctx.db.$count(people)).toBe(cap);
    expect(await ctx.db.$count(icloudContactLinks)).toBe(cap);
    const next = await preview(id);
    expect(next.counts).toMatchObject({ new: 3, unchanged: cap });
    expect(next.people.map((p: { displayName: string }) => p.displayName).sort()).toEqual([`Person${cap + 1} Family${cap + 1}`, `Person${cap + 2} Family${cap + 2}`, `Person${cap + 3} Family${cap + 3}`].sort());
  }, 120_000);

  it("a card whose person went to the trash is silent: never offered, changed or removed", async () => {
    const { id } = await addAccount();
    stub.putCard("ana.vcf", card("A-1", "Ana Silva"));
    await apply(id, { token: (await preview(id)).token });
    const [person] = await ctx.db.select().from(people);
    expect((await call({ method: "DELETE", url: `/api/v1/people/${person!.id}` })).statusCode).toBe(204);
    stub.putCard("ana.vcf", card("A-1", "Ana Silva", "TEL:+1 555 0100"));
    expect((await preview(id)).counts).toMatchObject({ cards: 1, new: 0, changed: 0, removed: 0, unchanged: 0 });
    stub.state.cards.delete("ana.vcf");
    expect((await preview(id)).counts).toMatchObject({ cards: 0, new: 0, changed: 0, removed: 0 });
  });
});
