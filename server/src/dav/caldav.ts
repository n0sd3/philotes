// CalDAV (RFC 4791) as Philotes uses it: list the calendars of the home, read the resources of a time range, and
// GET, PUT and DELETE one resource with its etag. Nothing here retries a write.
import { DavError, type DavContext, davRequest, expectMultistatus } from "./http.js";
import { canonicalUrl, insideCollection, resolveHref, resourceNameOfHref, sameHome, samePath } from "./paths.js";
import { allowedUrl, ICLOUD_LIMITS } from "./providers.js";
import { APPLE_ICAL, CALDAV, CALSERVER, DAV, type DavEntry, childrenNamed, hasResourceType, normalizeEtag, parseMultistatus, propOf, propText } from "./xml.js";

export type RemoteCalendar = { url: string; name: string; color: string | null; readOnly: boolean };
/** `complete`: the body was whole, the privileges were answered and no calendar was left out by the cap. */
export type CalendarListing = { calendars: RemoteCalendar[]; complete: boolean };

const NS = `xmlns:d="DAV:" xmlns:c="${CALDAV}" xmlns:cs="${CALSERVER}" xmlns:ic="${APPLE_ICAL}"`;
const listBody = (privileges: boolean) =>
  `<?xml version="1.0" encoding="utf-8"?><d:propfind ${NS}><d:prop><d:resourcetype/><d:displayname/>${privileges ? "<d:current-user-privilege-set/>" : ""}<c:supported-calendar-component-set/><cs:getctag/><ic:calendar-color/></d:prop></d:propfind>`;

// A server that refuses the whole PROPFIND because of one property it does not know; 401, 404 and 429 are not that.
const PROPERTY_REFUSALS = new Set([400, 403, 405, 415, 422, 501]);
const WRITE_PRIVILEGES = ["write", "write-content", "all"];
const COLOR = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;

/** A home that answers 404 (or now lives elsewhere): the caller discovers again. */
export const homeMoved = (error: unknown) => error instanceof DavError && error.status === 404 && error.code === "PROTOCOL";

function calendarOf(entry: DavEntry, base: string, ctx: DavContext): RemoteCalendar | null {
  // iCloud declares the CalDAV namespace on the element itself; the reader resolves it like any prefix.
  if (!hasResourceType(entry, CALDAV, "calendar") || hasResourceType(entry, CALSERVER, "subscribed")) return null;
  if (hasResourceType(entry, CALDAV, "schedule-inbox") || hasResourceType(entry, CALDAV, "schedule-outbox") || hasResourceType(entry, CALSERVER, "notification")) return null;
  // A missing or empty component set counts as "events too"; one that lists components must list VEVENT.
  const components = childrenNamed(propOf(entry, CALDAV, "supported-calendar-component-set"), CALDAV, "comp");
  if (components.length && !components.some((c) => c.attrs.name?.toUpperCase() === "VEVENT")) return null;
  let url: string;
  try {
    url = canonicalUrl(resolveHref(entry.href, base) ?? "", true);
  } catch {
    return null;
  }
  if (!allowedUrl(ctx.provider, url, ctx.davDev)) return null;
  const privileges = childrenNamed(propOf(entry, DAV, "current-user-privilege-set"), DAV, "privilege").flatMap((p) => p.children.filter((c) => c.ns === DAV).map((c) => c.name));
  const color = propText(entry, APPLE_ICAL, "calendar-color");
  const name = propText(entry, DAV, "displayname");
  return {
    url,
    name: name || resourceNameOfHref(url),
    color: color && COLOR.test(color) ? color.slice(0, 7).toLowerCase() : null,
    // Unknown privileges count as read-only.
    readOnly: !privileges.some((p) => WRITE_PRIVILEGES.includes(p)),
  };
}

export async function listCalendars(ctx: DavContext, homeUrl: string): Promise<CalendarListing> {
  let withPrivileges = true;
  let response = await davRequest(ctx, "PROPFIND", homeUrl, { depth: "1", body: listBody(true) });
  if (PROPERTY_REFUSALS.has(response.status)) {
    withPrivileges = false;
    response = await davRequest(ctx, "PROPFIND", homeUrl, { depth: "1", body: listBody(false) });
  }
  // A home that answers from another host (a partition moved) counts as moved: the caller discovers it again.
  if (response.status === 404 || !sameHome(response.url, homeUrl)) throw new DavError("PROTOCOL", 404, "PROPFIND");
  const ms = parseMultistatus(expectMultistatus(response, "PROPFIND"));
  const all = ms.responses.filter((r) => !samePath(r.href, homeUrl)).flatMap((r) => calendarOf(r, response.url, ctx) ?? []);
  const unique = [...new Map(all.map((c) => [c.url, c])).values()];
  return {
    calendars: unique.slice(0, ICLOUD_LIMITS.calendarsMax),
    complete: !ms.incomplete && withPrivileges && unique.length <= ICLOUD_LIMITS.calendarsMax,
  };
}

export type RemoteResource = { name: string; etag: string | null; data: string };

const utcRange = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** The resources with a VEVENT in [start, end) (UTC), without `expand`: Philotes expands recurrences itself. */
export async function queryEvents(ctx: DavContext, calendarUrl: string, start: number, end: number): Promise<RemoteResource[]> {
  const body =
    `<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:d="DAV:" xmlns:c="${CALDAV}"><d:prop><d:getetag/><c:calendar-data/></d:prop>` +
    `<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${utcRange(start)}" end="${utcRange(end)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
  const response = await davRequest(ctx, "REPORT", calendarUrl, { depth: "1", body, timeoutMs: ICLOUD_LIMITS.reportMs });
  const ms = parseMultistatus(expectMultistatus(response, "REPORT"));
  // A cut answer would show a month with events missing: it is a failure of that calendar, never a shorter list.
  if (ms.incomplete) throw new DavError("TOO_LARGE", 507, "REPORT");
  const out: RemoteResource[] = [];
  for (const entry of ms.responses) {
    if (samePath(entry.href, calendarUrl) || !insideCollection(calendarUrl, entry.href)) continue;
    const data = propOf(entry, CALDAV, "calendar-data")?.text;
    if (!data) continue;
    out.push({ name: resourceNameOfHref(entry.href), etag: normalizeEtag(propText(entry, DAV, "getetag")), data });
  }
  return out;
}

export async function getEtag(ctx: DavContext, url: string): Promise<string | null> {
  const body = `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:getetag/></d:prop></d:propfind>`;
  const response = await davRequest(ctx, "PROPFIND", url, { depth: "0", body });
  if (response.status === 404) return null;
  const ms = parseMultistatus(expectMultistatus(response, "PROPFIND"));
  return ms.responses.map((r) => normalizeEtag(propText(r, DAV, "getetag"))).find(Boolean) ?? null;
}

/** GET of one resource; null when it is not there. */
export async function getResource(ctx: DavContext, url: string): Promise<{ etag: string | null; data: string } | null> {
  const response = await davRequest(ctx, "GET", url, { headers: { accept: "text/calendar" }, maxBytes: ICLOUD_LIMITS.eventMaxBytes });
  if (response.status === 404 || response.status === 410) return null;
  if (response.status !== 200) throw new DavError("PROTOCOL", response.status, "GET");
  return { etag: normalizeEtag(response.headers.get("etag")), data: response.body };
}

/** PUT with If-Match or If-None-Match. The status is returned; a missing ETag is read with PROPFIND (never `If-Match: *`). */
export async function putResource(ctx: DavContext, url: string, data: string, condition: { ifMatch: string } | { ifNoneMatch: true }): Promise<{ status: number; etag: string | null }> {
  const headers: Record<string, string> = { "content-type": "text/calendar; charset=utf-8" };
  if ("ifMatch" in condition) headers["if-match"] = condition.ifMatch;
  else headers["if-none-match"] = "*";
  const response = await davRequest(ctx, "PUT", url, { body: data, headers });
  if (response.status < 200 || response.status >= 300) return { status: response.status, etag: null };
  return { status: response.status, etag: normalizeEtag(response.headers.get("etag")) ?? (await getEtag(ctx, url)) };
}

export async function deleteResource(ctx: DavContext, url: string, ifMatch: string): Promise<number> {
  return (await davRequest(ctx, "DELETE", url, { headers: { "if-match": ifMatch } })).status;
}
