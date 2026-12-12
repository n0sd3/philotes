// A small in-memory CalDAV/CardDAV server behind a stub `fetch`, for the route tests (no network). It answers the
// requests Philotes makes the way Radicale and iCloud do; the protocol itself is tested against Radicale in the
// *.dav.test.ts files.
import type { DavEndpoints } from "../dav/providers.js";

export const DAV_DEV: DavEndpoints = { caldav: "http://dav.stub/.well-known/caldav", carddav: "http://dav.stub/.well-known/carddav" };
export const STUB_APPLE_ID = "ana@example.com";
export const STUB_PASSWORD = "abcd-efgh-ijkl-mnop";

export type StubCalendar = { name: string; color?: string; readOnly?: boolean; components?: string[]; resources: Map<string, { etag: string; data: string }> };

export type StubState = {
  password: string;
  calendars: Map<string, StubCalendar>;
  cards: Map<string, { etag: string; data: string }>;
  hits: Array<{ method: string; path: string; headers: Record<string, string> }>;
  /** Paths answered 404 on REPORT. */
  missing: Set<string>;
  /** The calendar listing is cut (the last response is not closed). */
  calendarsCut: boolean;
  /** The card listing answers 507. */
  cardsCut: boolean;
  /** Every request answers 401, whatever the password (iCloud's temporary blocks). */
  refuseAll: boolean;
  /** Calendar ids that answer 401 while the rest of the account answers (one calendar of several refused). */
  refuseCalendars: Set<string>;
  /** The next PUT answers this status without writing (another client won the race). */
  nextPutStatus: number | null;
  /** PUT answers without an ETag header, as iCloud sometimes does. */
  putWithoutEtag: boolean;
  etagCounter: number;
};

export const stubState = (): StubState => ({
  password: STUB_PASSWORD,
  calendars: new Map([["home", { name: "Home", color: "#FF2968FF", resources: new Map() }]]),
  cards: new Map(),
  hits: [],
  missing: new Set(),
  calendarsCut: false,
  cardsCut: false,
  refuseAll: false,
  refuseCalendars: new Set(),
  nextPutStatus: null,
  putWithoutEtag: false,
  etagCounter: 0,
});

const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const response = (href: string, props: string, status = "HTTP/1.1 200 OK") =>
  `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>${status}</d:status></d:propstat></d:response>`;
const multistatus = (body: string, status = 207) =>
  new Response(
    `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:ic="http://apple.com/ns/ical/" xmlns:card="urn:ietf:params:xml:ns:carddav">${body}</d:multistatus>`,
    { status, headers: { "content-type": "application/xml; charset=utf-8" } },
  );

export function stubDav(): { state: StubState; fetch: typeof fetch; putCard(name: string, data: string): void; putEvent(calendar: string, name: string, data: string): string } {
  const state = stubState();
  const nextEtag = () => `"e${++state.etagCounter}"`;

  const handle = async (url: URL, method: string, headers: Record<string, string>, body: string): Promise<Response> => {
    const expected = `Basic ${Buffer.from(`${STUB_APPLE_ID}:${state.password}`).toString("base64")}`;
    if (state.refuseAll || headers.authorization !== expected) return new Response("Unauthorized", { status: 401 });
    const path = decodeURIComponent(url.pathname);
    const segments = path.split("/").filter(Boolean);

    if (method === "PROPFIND" && body.includes("current-user-principal")) return multistatus(response(path, "<d:current-user-principal><d:href>/p/</d:href></d:current-user-principal>"));
    if (method === "PROPFIND" && body.includes("calendar-home-set")) return multistatus(response(path, "<c:calendar-home-set><d:href>/cal/</d:href></c:calendar-home-set>"));
    if (method === "PROPFIND" && body.includes("addressbook-home-set")) return multistatus(response(path, "<card:addressbook-home-set><d:href>/card/</d:href></card:addressbook-home-set>"));

    if (segments[0] === "cal" && segments.length === 1 && method === "PROPFIND") {
      const entries = [...state.calendars].map(([id, c]) => {
        const privileges = body.includes("current-user-privilege-set")
          ? `<d:current-user-privilege-set><d:privilege><d:read/></d:privilege>${c.readOnly ? "" : "<d:privilege><d:write/></d:privilege>"}</d:current-user-privilege-set>`
          : "";
        const comps = `<c:supported-calendar-component-set>${(c.components ?? ["VEVENT"]).map((n) => `<c:comp name="${n}"/>`).join("")}</c:supported-calendar-component-set>`;
        return response(`/cal/${id}/`, `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>${esc(c.name)}</d:displayname>${c.color ? `<ic:calendar-color>${c.color}</ic:calendar-color>` : ""}${privileges}${comps}`);
      });
      const all = response("/cal/", "<d:resourcetype><d:collection/></d:resourcetype>") + entries.join("");
      return multistatus(state.calendarsCut ? `${all}<d:response><d:href>/cal/cut/</d:href><d:propst` : all);
    }

    if (segments[0] === "cal" && segments.length >= 2) {
      if (state.refuseCalendars.has(segments[1]!)) return new Response("Unauthorized", { status: 401 });
      const calendar = state.calendars.get(segments[1]!);
      if (!calendar || state.missing.has(segments[1]!)) return new Response("Not Found", { status: 404 });
      if (method === "REPORT") {
        return multistatus(
          [...calendar.resources].map(([name, r]) => response(`/cal/${segments[1]}/${encodeURIComponent(name)}`, `<d:getetag>${esc(r.etag)}</d:getetag><c:calendar-data>${esc(r.data)}</c:calendar-data>`)).join(""),
        );
      }
      const name = segments[2];
      if (!name) return new Response("Method Not Allowed", { status: 405 });
      const current = calendar.resources.get(name);
      if (method === "GET") return current ? new Response(current.data, { status: 200, headers: { etag: current.etag, "content-type": "text/calendar" } }) : new Response("", { status: 404 });
      if (method === "PROPFIND") return current ? multistatus(response(path, `<d:getetag>${esc(current.etag)}</d:getetag>`)) : new Response("", { status: 404 });
      if (calendar.readOnly) return new Response("Forbidden", { status: 403 });
      if (method === "PUT") {
        if (state.nextPutStatus !== null) {
          const status = state.nextPutStatus;
          state.nextPutStatus = null;
          return new Response("", { status });
        }
        if (headers["if-none-match"] === "*" && current) return new Response("", { status: 412 });
        if (headers["if-match"] && headers["if-match"] !== current?.etag) return new Response("", { status: 412 });
        const etag = nextEtag();
        calendar.resources.set(name, { etag, data: body });
        return new Response(current ? null : "", { status: current ? 204 : 201, headers: state.putWithoutEtag ? {} : { etag } });
      }
      if (method === "DELETE") {
        if (!current) return new Response("", { status: 404 });
        if (headers["if-match"] !== current.etag) return new Response("", { status: 412 });
        calendar.resources.delete(name);
        return new Response(null, { status: 204 });
      }
    }

    if (segments[0] === "card" && segments.length === 1 && method === "PROPFIND") {
      return multistatus(response("/card/", "<d:resourcetype><d:collection/></d:resourcetype>") + response("/card/book/", "<d:resourcetype><d:collection/><card:addressbook/></d:resourcetype><d:displayname>Contacts</d:displayname>"));
    }
    if (segments[0] === "card" && segments[1] === "book" && method === "PROPFIND") {
      if (state.cardsCut) return new Response("", { status: 507 });
      return multistatus(
        response("/card/book/", "<d:resourcetype><d:collection/><card:addressbook/></d:resourcetype>") +
          [...state.cards].map(([name, c]) => response(`/card/book/${name}`, `<d:getetag>${esc(c.etag)}</d:getetag><d:getcontentlength>${Buffer.byteLength(c.data)}</d:getcontentlength><d:resourcetype/>`)).join(""),
      );
    }
    if (segments[0] === "card" && segments[1] === "book" && method === "REPORT") {
      const hrefs = [...body.matchAll(/<d:href>([^<]+)<\/d:href>/g)].map((m) => m[1]!);
      return multistatus(
        hrefs
          .map((href) => {
            const name = href.split("/").pop()!;
            const c = state.cards.get(name);
            return c ? response(href, `<d:getetag>${esc(c.etag)}</d:getetag><card:address-data>${esc(c.data)}</card:address-data>`) : response(href, "", "HTTP/1.1 404 Not Found");
          })
          .join(""),
      );
    }
    return new Response("Not Found", { status: 404 });
  };

  const fetchStub = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const headers = (init?.headers ?? {}) as Record<string, string>;
    state.hits.push({ method, path: url.pathname, headers });
    return handle(url, method, headers, typeof init?.body === "string" ? init.body : "");
  }) as typeof fetch;

  return {
    state,
    fetch: fetchStub,
    putCard(name, data) {
      state.cards.set(name, { etag: nextEtag(), data });
    },
    putEvent(calendar, name, data) {
      const etag = nextEtag();
      state.calendars.get(calendar)!.resources.set(name, { etag, data });
      return etag;
    },
  };
}
