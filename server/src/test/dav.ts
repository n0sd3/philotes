// Helpers of the tests against the throwaway CalDAV/CardDAV server (`tools/check.sh test-dav`). Importing this file
// without TEST_DAV_URL fails the test file: a DAV test never passes by skipping.
import { randomBytes } from "node:crypto";
import type { DavEndpoints } from "../dav/providers.js";

const url = process.env.TEST_DAV_URL;
if (!url) throw new Error("TEST_DAV_URL is not set; run the DAV tests through tools/check.sh test-dav");
export const DAV_URL = url.replace(/\/+$/, "");
export const DAV_PASSWORD = process.env.TEST_DAV_PASSWORD || "philotes-dev-only";

/** The throwaway server as the dev provider sees it (what DAV_DEV_URL gives). */
export const DAV_SERVER: DavEndpoints = { caldav: `${DAV_URL}/.well-known/caldav`, carddav: `${DAV_URL}/.well-known/carddav` };

/** Direct requests for preparing and checking the server (not the code under test). */
export function davUser(user: string) {
  const auth = `Basic ${Buffer.from(`${user}:${DAV_PASSWORD}`).toString("base64")}`;
  const home = `${DAV_URL}/${user}/`;
  const send = async (method: string, path: string, body?: string, headers: Record<string, string> = {}) => {
    const res = await fetch(path.startsWith("http") ? path : `${home}${path}`, { method, headers: { authorization: auth, ...headers }, body });
    return { status: res.status, headers: res.headers, text: await res.text() };
  };
  const expectStatus = async (what: string, result: Promise<{ status: number; text: string }>, ...ok: number[]) => {
    const { status } = await result;
    if (!ok.includes(status)) throw new Error(`${what}: ${status}`);
  };
  return {
    home,
    send,
    /** A new calendar with a name of its own; `components` defaults to events. */
    async makeCalendar(displayName: string, components = ["VEVENT"]) {
      const slug = `cal-${randomBytes(4).toString("hex")}`;
      const body = `<?xml version="1.0" encoding="utf-8"?><c:mkcalendar xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:set><d:prop><d:displayname>${displayName}</d:displayname><c:supported-calendar-component-set>${components.map((c) => `<c:comp name="${c}"/>`).join("")}</c:supported-calendar-component-set></d:prop></d:set></c:mkcalendar>`;
      await expectStatus("MKCALENDAR", send("MKCALENDAR", `${slug}/`, body, { "content-type": "application/xml" }), 201);
      return slug;
    },
    async makeAddressBook() {
      const slug = `book-${randomBytes(4).toString("hex")}`;
      const body = `<?xml version="1.0" encoding="utf-8"?><d:mkcol xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav"><d:set><d:prop><d:resourcetype><d:collection/><card:addressbook/></d:resourcetype><d:displayname>Contacts</d:displayname></d:prop></d:set></d:mkcol>`;
      await expectStatus("MKCOL", send("MKCOL", `${slug}/`, body, { "content-type": "application/xml" }), 201);
      return slug;
    },
    /** PUT as another client would; returns the ETag. */
    async put(path: string, data: string, type: "text/calendar" | "text/vcard") {
      const res = await send("PUT", path, data, { "content-type": `${type}; charset=utf-8` });
      if (res.status !== 201 && res.status !== 204) throw new Error(`PUT: ${res.status}`);
      return res.headers.get("etag");
    },
    async get(path: string) {
      return send("GET", path);
    },
    async remove(path: string) {
      await expectStatus("DELETE", send("DELETE", path), 200, 204, 404);
    },
    /** Every collection of the home, removed: tests of the whole home start from nothing. */
    async clearHome() {
      const res = await send("PROPFIND", "", `<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>`, { depth: "1" });
      if (res.status === 404) return;
      const own = new URL(home).pathname;
      for (const [, href] of res.text.matchAll(/<(?:\w+:)?href>([^<]+)<\/(?:\w+:)?href>/g)) {
        const path = decodeURIComponent(href!);
        if (path.replace(/\/+$/, "") !== decodeURIComponent(own).replace(/\/+$/, "")) await this.remove(`${DAV_URL}${href}`);
      }
    },
    /** The collection's change markers, to prove a read changed nothing. */
    async markers(path: string) {
      const res = await send("PROPFIND", path, `<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/"><d:prop><cs:getctag/><d:sync-token/></d:prop></d:propfind>`, { depth: "0" });
      return {
        ctag: /getctag[^>]*>([^<]*)</.exec(res.text)?.[1] ?? null,
        syncToken: /sync-token[^>]*>([^<]*)</.exec(res.text)?.[1] ?? null,
      };
    },
  };
}

export const icsOf = (...lines: string[]) => `${["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Other//Client//EN", ...lines, "END:VCALENDAR"].join("\r\n")}\r\n`;
export const vcardOf = (uid: string, first: string, last: string, ...lines: string[]) =>
  ["BEGIN:VCARD", "VERSION:3.0", `UID:${uid}`, `N:${last};${first};;;`, `FN:${first} ${last}`, ...lines, "END:VCARD", ""].join("\r\n");
