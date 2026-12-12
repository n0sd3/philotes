import { describe, expect, it } from "vitest";
import { homeMoved, listCalendars, queryEvents } from "./caldav.js";
import { fetchBisecting, listBooks, listCards, multigetCards, planBatches } from "./carddav.js";
import { discover } from "./discovery.js";
import { DavError, type DavContext, davRequest } from "./http.js";
import { canonicalPath, insideCollection, resourceIdOf, resourceNameOf, resourceUrl, samePath } from "./paths.js";
import { allowedUrl, type DavEndpoints, ICLOUD_LIMITS } from "./providers.js";
import { parseMultistatus, parseXml, XmlError } from "./xml.js";

const DEV: DavEndpoints = { caldav: "http://dav.test:5232/.well-known/caldav", carddav: "http://dav.test:5232/.well-known/carddav" };

describe("host rule", () => {
  it.each([
    ["https://caldav.icloud.com/", true],
    ["https://p42-caldav.icloud.com/123/calendars/", true],
    ["https://icloud.com/", true],
    ["http://caldav.icloud.com/", false],
    ["https://caldav.icloud.com:8443/", false],
    ["https://ana:x@caldav.icloud.com/", false],
    ["https://caldav.icloud.com./", false],
    ["https://evilicloud.com/", false],
    ["https://icloud.com.evil.test/", false],
    ["https://17.0.0.1/", false],
    ["https://[::1]/", false],
    ["not a url", false],
  ])("icloud %s → %s", (url, allowed) => {
    expect(allowedUrl("icloud", url, null)).toBe(allowed);
  });

  it("dev allows only the one origin of DAV_DEV_URL, and nothing without it", () => {
    expect(allowedUrl("dev", "http://dav.test:5232/ana/", DEV)).toBe(true);
    expect(allowedUrl("dev", "http://dav.test:5233/ana/", DEV)).toBe(false);
    expect(allowedUrl("dev", "https://dav.test:5232/ana/", DEV)).toBe(false);
    expect(allowedUrl("dev", "https://caldav.icloud.com/", DEV)).toBe(false);
    expect(allowedUrl("dev", "http://dav.test:5232/", null)).toBe(false);
  });
});

describe("xml", () => {
  it("refuses entities and DOCTYPE (no expansion, no outside fetch)", () => {
    const bomb = `<?xml version="1.0"?><!DOCTYPE d [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]><d:multistatus xmlns:d="DAV:">&b;</d:multistatus>`;
    expect(() => parseXml(bomb)).toThrow(XmlError);
    const external = `<?xml version="1.0"?><!DOCTYPE d [<!ENTITY x SYSTEM "file:///etc/passwd">]><d>&x;</d>`;
    expect(() => parseXml(external)).toThrow(XmlError);
  });

  it("refuses depth, node count and length over the limits", () => {
    expect(() => parseXml(`${"<a>".repeat(100)}${"</a>".repeat(100)}`, { maxDepth: 64 })).toThrow(XmlError);
    expect(() => parseXml(`<a>${"<b/>".repeat(50)}</a>`, { maxNodes: 10 })).toThrow(XmlError);
    expect(() => parseXml(`<a>${"x".repeat(100)}</a>`, { maxLength: 50 })).toThrow(XmlError);
  });

  it("resolves namespaces declared on the element itself, as iCloud writes them", () => {
    const body = `<multistatus xmlns="DAV:"><response><href>/c/</href><propstat><prop><resourcetype><collection/><calendar xmlns="urn:ietf:params:xml:ns:caldav"/></resourcetype></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`;
    const ms = parseMultistatus(body);
    expect(ms.incomplete).toBe(false);
    expect(ms.responses[0]!.props.flatMap((p) => p.children.flatMap((c) => c.children.map((x) => `${x.ns}|${x.name}`)))).toContain("urn:ietf:params:xml:ns:caldav|calendar");
  });

  it("a cut body keeps the whole responses and says it is incomplete", () => {
    const whole = `<d:response><d:href>/c/a.ics</d:href><d:propstat><d:prop><d:getetag>"1"</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
    const ms = parseMultistatus(`<d:multistatus xmlns:d="DAV:">${whole}<d:response><d:href>/c/b.ics</d:href><d:propst`);
    expect(ms.responses.map((r) => r.href)).toEqual(["/c/a.ics"]);
    expect(ms.incomplete).toBe(true);
  });

  it("a body that is not a multistatus is a protocol error", () => {
    expect(() => parseMultistatus("<html>hi</html>")).toThrow(DavError);
    expect(() => parseMultistatus("not xml")).toThrow(DavError);
  });
});

describe("paths", () => {
  it("compares escaped and literal spellings as the same path", () => {
    expect(canonicalPath("/ana%40example.com/cal/")).toBe(canonicalPath("/ana@example.com/cal/"));
    expect(samePath("https://h.icloud.com/a/b/", "/a/b")).toBe(true);
  });

  it("only a direct child is inside a collection", () => {
    expect(insideCollection("/cal/", "/cal/x.ics")).toBe(true);
    expect(insideCollection("/cal/", "/cal/")).toBe(false);
    expect(insideCollection("/cal/", "/calendar/x.ics")).toBe(false);
    expect(insideCollection("/cal/", "/cal/sub/x.ics")).toBe(false);
    expect(insideCollection("/cal/", "/other/x.ics")).toBe(false);
  });

  it("a resource href on another origin is never inside the collection, even with the same path", () => {
    const cal = "https://p01-caldav.icloud.com/1/cal/";
    expect(insideCollection(cal, "/1/cal/x.ics")).toBe(true);
    expect(insideCollection(cal, "https://p01-caldav.icloud.com:443/1/cal/x.ics")).toBe(true);
    expect(insideCollection(cal, "https://evil.example/1/cal/x.ics")).toBe(false);
    expect(insideCollection(cal, "https://p02-caldav.icloud.com/1/cal/x.ics")).toBe(false);
    expect(insideCollection(cal, "//evil.example/1/cal/x.ics")).toBe(false);
    expect(insideCollection(cal, "http://[")).toBe(false);
  });

  it("resource ids round-trip and refuse names that would leave the calendar", () => {
    const id = resourceIdOf("a b@c.ics");
    expect(resourceNameOf(id)).toBe("a b@c.ics");
    expect(resourceUrl("https://h.icloud.com/1/cal/", "a b@c.ics")).toBe("https://h.icloud.com/1/cal/a%20b%40c.ics");
    for (const bad of ["..", ".", "a/b", "x\u0001", "x".repeat(256)]) expect(resourceNameOf(resourceIdOf(bad))).toBeNull();
    expect(resourceNameOf("not base64!")).toBeNull();
    expect(resourceNameOf(Buffer.from([0xff, 0xfe]).toString("base64url"))).toBeNull();
  });
});

// ---- requests against a stub fetch ----

type Hit = { method: string; url: string; headers: Record<string, string>; body: string | undefined; signal: AbortSignal | undefined };

function stub(answer: (hit: Hit) => Response | Promise<Response>): { ctx: DavContext; hits: Hit[] } {
  const hits: Hit[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const hit = { method: init?.method ?? "GET", url: String(input), headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body as string | undefined, signal: init?.signal ?? undefined };
    hits.push(hit);
    return answer(hit);
  }) as typeof globalThis.fetch;
  return { ctx: { provider: "icloud", davDev: null, fetch, user: "ana@example.com", password: "abcd-efgh-ijkl-mnop" }, hits };
}

const xml = (body: string, status = 207, headers: Record<string, string> = {}) => new Response(body, { status, headers: { "content-type": "application/xml", ...headers } });

describe("davRequest", () => {
  it("follows a redirect inside the rule, and never sends the password to a host outside it", async () => {
    const { ctx, hits } = stub((hit) =>
      hit.url === "https://caldav.icloud.com/" ? new Response(null, { status: 301, headers: { location: "https://evil.test/steal" } }) : new Response("ok"),
    );
    await expect(davRequest(ctx, "PROPFIND", "https://caldav.icloud.com/")).rejects.toMatchObject({ code: "HOST_REFUSED" });
    expect(hits.map((h) => h.url)).toEqual(["https://caldav.icloud.com/"]);
  });

  it("follows relative redirects, at most three hops", async () => {
    let n = 0;
    const { ctx } = stub(() => new Response(null, { status: 302, headers: { location: `/hop${++n}` } }));
    await expect(davRequest(ctx, "GET", "https://caldav.icloud.com/")).rejects.toMatchObject({ code: "PROTOCOL" });
    expect(n).toBe(ICLOUD_LIMITS.redirectsMax + 1);
  });

  it.each([
    [401, {}, "AUTH_FAILED"],
    [429, {}, "RATE_LIMITED"],
    [503, { "retry-after": "30" }, "RATE_LIMITED"],
    [503, {}, "SERVER_ERROR"],
    [500, {}, "SERVER_ERROR"],
  ])("status %i is thrown as %s", async (status, headers, code) => {
    const { ctx } = stub(() => new Response("no", { status, headers }));
    await expect(davRequest(ctx, "GET", "https://caldav.icloud.com/")).rejects.toMatchObject({ code, status });
  });

  it.each([401, 429, 500, 503])("the body of a refused answer (%i) is cancelled, not left running", async (status) => {
    let cancelled = false;
    const body = new ReadableStream({ cancel: () => void (cancelled = true) });
    const { ctx } = stub(() => new Response(body, { status }));
    await expect(davRequest(ctx, "GET", "https://caldav.icloud.com/")).rejects.toBeInstanceOf(DavError);
    expect(cancelled).toBe(true);
  });

  it.each([403, 404, 412, 507])("status %i is returned to the caller", async (status) => {
    const { ctx } = stub(() => new Response("x", { status }));
    expect((await davRequest(ctx, "GET", "https://caldav.icloud.com/")).status).toBe(status);
  });

  it("a body over the cap is TOO_LARGE, even when it trickles in", async () => {
    const { ctx } = stub(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              for (let i = 0; i < 10; i++) controller.enqueue(new Uint8Array(100));
              controller.close();
            },
          }),
        ),
    );
    await expect(davRequest(ctx, "GET", "https://caldav.icloud.com/", { maxBytes: 500 })).rejects.toMatchObject({ code: "TOO_LARGE" });
  });

  it("a server that never answers is a TIMEOUT: the deadline reaches fetch", async () => {
    // Settles only when the request's signal aborts, as fetch does.
    const { ctx } = stub((hit) => new Promise<Response>((_, reject) => hit.signal?.addEventListener("abort", () => reject(hit.signal!.reason))));
    await expect(davRequest(ctx, "GET", "https://caldav.icloud.com/", { timeoutMs: 20 })).rejects.toMatchObject({ code: "TIMEOUT" });
    // The login test's overall deadline bounds every request made with the context.
    await expect(davRequest({ ...ctx, deadlineAt: Date.now() + 20 }, "GET", "https://caldav.icloud.com/")).rejects.toMatchObject({ code: "TIMEOUT" });
  });

  it("network and TLS failures carry only a code", async () => {
    const { ctx } = stub(() => Promise.reject(new TypeError("fetch failed", { cause: { code: "CERT_HAS_EXPIRED" } })));
    const error = await davRequest(ctx, "GET", "https://caldav.icloud.com/x/ana@example.com/").catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "TLS_FAILED" });
    expect(String((error as Error).message)).not.toMatch(/icloud|ana|abcd/);
    const { ctx: ctx2 } = stub(() => Promise.reject(new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } })));
    await expect(davRequest(ctx2, "GET", "https://caldav.icloud.com/")).rejects.toMatchObject({ code: "HOST_UNREACHABLE" });
  });

  it("sends Basic auth, Depth and the XML content type", async () => {
    const { ctx, hits } = stub(() => new Response("", { status: 207 }));
    await davRequest(ctx, "PROPFIND", "https://caldav.icloud.com/", { depth: "1", body: "<x/>" });
    expect(hits[0]!.headers).toMatchObject({
      authorization: `Basic ${Buffer.from("ana@example.com:abcd-efgh-ijkl-mnop").toString("base64")}`,
      depth: "1",
      "content-type": 'application/xml; charset="utf-8"',
    });
  });
});

const response = (href: string, props: string, status = "HTTP/1.1 200 OK") =>
  `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>${status}</d:status></d:propstat></d:response>`;
const ms = (...responses: string[]) =>
  `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:ic="http://apple.com/ns/ical/" xmlns:card="urn:ietf:params:xml:ns:carddav">${responses.join("")}</d:multistatus>`;

describe("discovery", () => {
  it("refuses a home on a host outside the rule", async () => {
    const { ctx } = stub((hit) =>
      hit.url === "https://caldav.icloud.com/"
        ? xml(ms(response("/", "<d:current-user-principal><d:href>/123/principal/</d:href></d:current-user-principal>")))
        : xml(ms(response("/123/principal/", "<c:calendar-home-set><d:href>https://evil.test/123/calendars/</d:href></c:calendar-home-set>"))),
    );
    await expect(discover(ctx, "caldav", "https://caldav.icloud.com/")).rejects.toMatchObject({ code: "HOST_REFUSED" });
  });

  it("a cut answer is malformed, even when its first response is whole", async () => {
    const cut = (body: string) => `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${body}<d:response><d:href>/x`;
    const principal = response("/", "<d:current-user-principal><d:href>/123/principal/</d:href></d:current-user-principal>");
    const { ctx } = stub(() => xml(cut(principal)));
    await expect(discover(ctx, "caldav", "https://caldav.icloud.com/")).rejects.toMatchObject({ code: "PROTOCOL" });
    const { ctx: second } = stub((hit) =>
      hit.url === "https://caldav.icloud.com/" ? xml(ms(principal)) : xml(cut(response("/123/principal/", "<c:calendar-home-set><d:href>/123/calendars/</d:href></c:calendar-home-set>"))),
    );
    await expect(discover(second, "caldav", "https://caldav.icloud.com/")).rejects.toMatchObject({ code: "PROTOCOL" });
  });

  it("follows the principal to a partition host", async () => {
    const { ctx } = stub((hit) =>
      hit.url === "https://caldav.icloud.com/"
        ? xml(ms(response("/", "<d:current-user-principal><d:href>/123/principal/</d:href></d:current-user-principal>")))
        : xml(ms(response("/123/principal/", "<c:calendar-home-set><d:href>https://p42-caldav.icloud.com:443/123/calendars</d:href></c:calendar-home-set>"))),
    );
    expect((await discover(ctx, "caldav", "https://caldav.icloud.com/")).homeUrl).toBe("https://p42-caldav.icloud.com/123/calendars/");
  });
});

describe("calendars", () => {
  const home = "https://p42-caldav.icloud.com/123/calendars/";
  const cal = (path: string, extra: string) => response(path, `<d:resourcetype><d:collection/>${extra}</d:resourcetype>`);

  it("keeps event calendars only, reads color and privileges, and leaves out subscriptions, inbox and task lists", async () => {
    const { ctx } = stub(() =>
      xml(
        ms(
          response("/123/calendars/", "<d:resourcetype><d:collection/></d:resourcetype>"),
          response(
            "/123/calendars/home/",
            `<d:resourcetype><d:collection/><calendar xmlns="urn:ietf:params:xml:ns:caldav"/></d:resourcetype><d:displayname>Home</d:displayname><ic:calendar-color>#FF2968FF</ic:calendar-color><d:current-user-privilege-set><d:privilege><d:read/></d:privilege><d:privilege><d:write/></d:privilege></d:current-user-privilege-set><c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set>`,
          ),
          response(
            "/123/calendars/shared/",
            `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Shared</d:displayname><d:current-user-privilege-set><d:privilege><d:read/></d:privilege></d:current-user-privilege-set>`,
          ),
          response("/123/calendars/tasks/", `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><c:supported-calendar-component-set><c:comp name="VTODO"/></c:supported-calendar-component-set>`),
          cal("/123/calendars/inbox/", "<c:schedule-inbox/>"),
          cal("/123/calendars/holidays/", "<c:calendar/><cs:subscribed/>"),
        ),
      ),
    );
    const listing = await listCalendars(ctx, home);
    expect(listing.complete).toBe(true);
    expect(listing.calendars).toEqual([
      { url: `${home}home/`, name: "Home", color: "#ff2968", readOnly: false },
      { url: `${home}shared/`, name: "Shared", color: null, readOnly: true },
    ]);
  });

  it("asks again without privileges when the server refuses the property, and then the listing is not complete", async () => {
    const { ctx, hits } = stub((hit) => (hit.body?.includes("current-user-privilege-set") ? new Response("no", { status: 400 }) : xml(ms(cal("/123/calendars/a/", "<c:calendar/>")))));
    const listing = await listCalendars(ctx, home);
    expect(hits).toHaveLength(2);
    expect(listing).toMatchObject({ complete: false, calendars: [{ readOnly: true }] });
  });

  it("a privilege named write in another namespace is not write access", async () => {
    const { ctx } = stub(() =>
      xml(
        ms(
          response(
            "/123/calendars/shared/",
            `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Shared</d:displayname><d:current-user-privilege-set><d:privilege><d:read/></d:privilege><d:privilege><x:write xmlns:x="urn:example:other"/></d:privilege></d:current-user-privilege-set>`,
          ),
        ),
      ),
    );
    expect((await listCalendars(ctx, home)).calendars).toMatchObject([{ name: "Shared", readOnly: true }]);
  });

  it("a malformed href is skipped or named safely, never an exception", async () => {
    const { ctx } = stub(() =>
      xml(
        ms(
          cal("/123/calendars/bad%ZZ/", "<c:calendar/>"),
          cal("http://[/", "<c:calendar/>"),
          cal("/123/calendars/ok/", "<c:calendar/>"),
        ),
      ),
    );
    const listing = await listCalendars(ctx, home);
    expect(listing.calendars.map((c) => c.url.split("/").slice(-2)[0])).toEqual(["bad%ZZ", "ok"]);
    expect(listing.calendars[0]!.name).toBe("bad%ZZ");
  });

  it("an answer from another host (a moved partition) is a moved home, so it is discovered again", async () => {
    const { ctx } = stub((hit) =>
      hit.url.startsWith("https://p01-caldav.icloud.com/")
        ? new Response(null, { status: 301, headers: { location: "https://p02-caldav.icloud.com/123/calendars/" } })
        : xml(ms(cal("/123/calendars/a/", "<c:calendar/>"))),
    );
    await expect(listCalendars(ctx, "https://p01-caldav.icloud.com/123/calendars/")).rejects.toSatisfy(homeMoved);
  });

  it("a calendar query ignores hrefs on another origin", async () => {
    const data = `<c:calendar-data>BEGIN:VCALENDAR&#13;\nBEGIN:VEVENT&#13;\nUID:x&#13;\nEND:VEVENT&#13;\nEND:VCALENDAR&#13;\n</c:calendar-data>`;
    const { ctx } = stub(() => xml(ms(response("https://evil.example/123/calendars/a/x.ics", `<d:getetag>"1"</d:getetag>${data}`), response("/123/calendars/a/y.ics", `<d:getetag>"2"</d:getetag>${data}`))));
    expect((await queryEvents(ctx, `${home}a/`, 0, 1)).map((r) => r.name)).toEqual(["y.ics"]);
  });

  it("a calendar query that fails is an error, never an empty list", async () => {
    const { ctx } = stub(() => new Response("gone", { status: 404 }));
    await expect(queryEvents(ctx, `${home}a/`, 0, 1)).rejects.toMatchObject({ status: 404 });
    const { ctx: cut } = stub(() => xml(`<d:multistatus xmlns:d="DAV:"><d:response><d:href>/x`));
    await expect(queryEvents(cut, `${home}a/`, 0, 1)).rejects.toMatchObject({ code: "TOO_LARGE" });
  });

  it("a calendar query keeps only direct children of the calendar", async () => {
    const data = (uid: string) => `<c:calendar-data>BEGIN:VCALENDAR&#13;\nBEGIN:VEVENT&#13;\nUID:${uid}&#13;\nEND:VEVENT&#13;\nEND:VCALENDAR&#13;\n</c:calendar-data>`;
    const { ctx } = stub(() =>
      xml(ms(response("/123/calendars/a/x.ics", `<d:getetag>W/"1"</d:getetag>${data("x")}`), response("/123/calendars/b/y.ics", `<d:getetag>"2"</d:getetag>${data("y")}`))),
    );
    const got = await queryEvents(ctx, `${home}a/`, 0, 1);
    expect(got.map((r) => [r.name, r.etag])).toEqual([["x.ics", '"1"']]);
  });
});

describe("cards", () => {
  const book = "https://contacts.icloud.com/1/card/";
  const vcard = "BEGIN:VCARD&#13;\nVERSION:3.0&#13;\nFN:A&#13;\nEND:VCARD&#13;\n";

  it("a partition redirect of the address book home is a moved home", async () => {
    const { ctx } = stub((hit) => (hit.url.startsWith("https://contacts.") ? new Response(null, { status: 301, headers: { location: "https://p02-contacts.icloud.com/1/card/" } }) : xml(ms())));
    await expect(listBooks(ctx, book)).rejects.toSatisfy(homeMoved);
  });

  it("a card on another origin is neither listed nor taken from a multiget", async () => {
    const { ctx } = stub(() => xml(ms(response("https://evil.example/1/card/x.vcf", "<d:getetag>\"1\"</d:getetag><d:getcontentlength>10</d:getcontentlength><d:resourcetype/>"), response("/1/card/y.vcf", "<d:getetag>\"2\"</d:getetag><d:getcontentlength>10</d:getcontentlength><d:resourcetype/>"))));
    expect((await listCards(ctx, book)).cards.map((c) => c.path)).toEqual(["/1/card/y.vcf"]);
    const { ctx: multi } = stub(() => xml(ms(response("https://evil.example/1/card/x.vcf", `<d:getetag>"1"</d:getetag><card:address-data>${vcard}</card:address-data>`))));
    const got = await multigetCards(multi, book, [{ href: "/1/card/x.vcf", path: "/1/card/x.vcf", etag: null, size: 10 }]);
    expect(got.cards).toEqual([]);
  });

  it("a listing cut by the server is reported as incomplete", async () => {
    const { ctx } = stub(() => new Response("", { status: 507 }));
    expect(await listCards(ctx, "https://contacts.icloud.com/1/card/")).toEqual({ cards: [], complete: false });
  });

  it("batches by count and bytes; an unknown size counts as 64 KiB", () => {
    const items = Array.from({ length: 120 }, () => ({ size: 1000 }));
    expect(planBatches(items).map((b) => b.length)).toEqual([50, 50, 20]);
    const big = [{ size: 6 * 1024 * 1024 }, { size: 6 * 1024 * 1024 }, { size: null }];
    expect(planBatches(big).map((b) => b.length)).toEqual([1, 2]);
  });

  it("a batch over the cap is halved down to one card, which is skipped", async () => {
    const result = await fetchBisecting([1, 2, 3, 4, 5], async (batch) => {
      if (batch.includes(3) && batch.length >= 1) throw new DavError("TOO_LARGE", null);
      return batch;
    });
    expect(result.done.sort()).toEqual([1, 2, 4, 5]);
    expect(result.failed).toEqual([3]);
    await expect(fetchBisecting([1], async () => Promise.reject(new DavError("SERVER_ERROR", 500)))).rejects.toMatchObject({ code: "SERVER_ERROR" });
  });
});
