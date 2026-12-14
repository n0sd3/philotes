// iCloud Drive and Photos through the stub bridge (v0.7): allow-list shapes, the id of each answer, collections, what
// each route answers in each session state, the byte routes (headers, names, cuts, caps, deadlines, the browser
// leaving), every Drive write and its outcomes, and the streamed upload. The shared harness checks secrets, origin,
// owner header, that no forbidden route (a photo write, a permanent delete) was asked, and that no log line carries a
// name (every stub name holds "Synthetic").
import { request as httpRequest } from "node:http";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { BRIDGE_LIMITS } from "../../bridge/client.js";
import { DRIVE, driveEtag, HOSTILE_NAME, type SessionState, useBridgeTest } from "../../test/bridgeStub.js";

const t = useBridgeTest();
const { stub, call } = t;

const api = (path: string) => `/api/v1/apple/${path}`;
const get = async (path: string) => {
  const res = await call({ method: "GET", url: api(path) });
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
};
const post = (path: string, payload?: unknown) => call({ method: "POST", url: api(path), payload: payload as never });
const enc = encodeURIComponent;
const etag = (id: string) => driveEtag(stub.state.drive.get(id)!);
const errorOf = (res: { json(): { error: { code: string; details?: unknown } } }) => res.json().error;
const bridgeCalls = () => stub.calls.map((c) => `${c.method} ${c.path}`);

/**
 * A GET over a real socket: the status (null if the connection died before the head) and the body, or the failure of
 * reading it. A cut that comes right after the head can drop the head too; either way the browser keeps no file.
 */
async function fetchBytes(path: string) {
  const res = await fetch(`${await t.listen()}${api(path)}`, { headers: { cookie: t.cookie() } }).catch((error: unknown) => error as Error);
  if (res instanceof Error) return { status: null, body: res };
  const body = await res.arrayBuffer().then(
    (b) => Buffer.from(b),
    (error: unknown) => error as Error,
  );
  return { status: res.status, body };
}

const BYTE_POLICY = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

describe("photos", () => {
  it("counts, albums and a page through the allow-list: names, places and people are dropped", async () => {
    await t.signedIn();
    const counts = await get("photos/counts");
    expect(counts).toEqual({
      all: 40,
      favorites: 6,
      videos: 1,
      screenshots: 5,
      albums: [
        { id: "ALBUM-HOLIDAYS", name: "Synthetic Holidays", count: 12 },
        { id: "ALBUM-FAMILY", name: "Synthetic Family", count: 5 },
        { id: "ALBUM-EMPTY", name: "Synthetic Garden", count: 0 },
      ],
    });
    const page = await get("photos");
    expect(page.items).toHaveLength(40);
    expect(page.nextCursor).toBeNull();
    expect(page.items[0]).toEqual({ id: "PHOTO-0001", takenAt: "2026-07-28T10:00:00.000Z", kind: "photo", width: 4032, height: 3024, durationMs: null, favorite: true });
    expect(page.items[4]).toMatchObject({ kind: "video", durationMs: 12_345 });
    const body = JSON.stringify(page);
    for (const word of ["IMG_", "location", "people", "Synthetic Person"]) expect(body).not.toContain(word);
    expect(stub.calls.at(-1)?.query).toEqual({ view: "all", limit: "50" });
    expect((await get("photos?view=videos")).items.map((p: { id: string }) => p.id)).toEqual(["PHOTO-0005"]);
  });

  it("a long cursor (300 characters) pages on; a stale one is a validation error", async () => {
    await t.signedIn();
    BRIDGE_LIMITS.pageSize = 15;
    stub.state.cursorPad = 297;
    const first = await get("photos");
    expect(first.nextCursor).toHaveLength(300);
    const second = await get(`photos?cursor=${enc(first.nextCursor)}`);
    expect(second.items[0].id).toBe("PHOTO-0016");
    expect(stub.calls.at(-1)?.query.cursor).toBe(first.nextCursor);
    const stale = await call({ method: "GET", url: api("photos?cursor=v1:3") });
    expect([stale.statusCode, errorOf(stale).code]).toEqual([400, "VALIDATION_ERROR"]);
  });

  it("an album pages in its order; an unknown one is 404 album; a malformed id is 404 NOT_FOUND", async () => {
    await t.signedIn();
    expect((await get("photos/albums/ALBUM-FAMILY")).items.map((p: { id: string }) => p.id)).toEqual(["PHOTO-0011", "PHOTO-0012", "PHOTO-0013", "PHOTO-0014", "PHOTO-0015"]);
    const gone = await call({ method: "GET", url: api("photos/albums/ALBUM-NONE") });
    expect([gone.statusCode, errorOf(gone)]).toEqual([404, expect.objectContaining({ code: "APPLE_NOT_FOUND", details: { what: "album" } })]);
    const bad = await call({ method: "GET", url: api(`photos/albums/${"x".repeat(129)}`) });
    expect([bad.statusCode, errorOf(bad).code]).toEqual([404, "NOT_FOUND"]);
  });

  it("more than 50 photos in a page, or more than 500 albums, is outside the contract", async () => {
    await t.signedIn();
    stub.state.answerWith = { match: /^GET \/photos$/, body: { items: Array.from({ length: 51 }, (_, i) => ({ id: `P${i}`, kind: "photo" })), nextCursor: null } };
    expect(errorOf(await call({ method: "GET", url: api("photos") }))).toMatchObject({ code: "APPLE_BRIDGE_ERROR", details: { reason: "contract" } });
    stub.state.answerWith = { match: /^GET \/photos\/counts$/, body: { all: 1, albums: Array.from({ length: 501 }, (_, i) => ({ id: `A${i}`, name: "x", count: 1 })) } };
    expect(errorOf(await call({ method: "GET", url: api("photos/counts") }))).toMatchObject({ code: "APPLE_BRIDGE_ERROR" });
  });

  it("a thumbnail is inline with Philotes' own type and the byte headers; no Range, no coding asked", async () => {
    await t.signedIn();
    const res = await call({ method: "GET", url: api("photos/PHOTO-0003/thumb") });
    expect(res.statusCode).toBe(200);
    expect(res.headers).toMatchObject({
      "content-type": "image/gif",
      "content-disposition": "inline",
      "x-content-type-options": "nosniff",
      "content-security-policy": BYTE_POLICY,
      "cache-control": "no-store",
    });
    expect(res.headers["accept-ranges"]).toBeUndefined();
    expect(res.rawPayload.subarray(0, 6).toString()).toBe("GIF89a");
    expect(res.headers["content-length"]).toBe(String(res.rawPayload.length));
    const sent = stub.calls.at(-1)!;
    expect([sent.path, sent.query, sent.headers.range, sent.headers["accept-encoding"]]).toEqual(["/photos/PHOTO-0003/thumb", { size: "s" }, undefined, "identity"]);
    const medium = await call({ method: "GET", url: api("photos/PHOTO-0003/thumb?size=m") });
    expect(medium.headers["content-type"]).toBe("image/png");
    expect((await call({ method: "GET", url: api("photos/PHOTO-0003/thumb?size=xl") })).statusCode).toBe(400);
    expect((await call({ method: "HEAD", url: api("photos/PHOTO-0003/thumb") })).statusCode).toBe(404);
  });

  // D5: only the allow-list is inline, as Philotes' own text; anything else on an inline route is refused before a byte.
  it.each([
    ["image/png; charset=binary", 200, "image/png"],
    ["IMAGE/JPEG", 200, "image/jpeg"],
    ["image/webp", 200, "image/webp"],
    ["image/avif", 200, "image/avif"],
    ["image/heic", 200, "image/heic"],
    ["image/svg+xml", 502, null],
    ["text/html", 502, null],
    ["image/tiff", 502, null],
    ["application/octet-stream", 502, null],
  ])("an image declared %s → %i", async (declared, status, sentType) => {
    await t.signedIn();
    stub.state.byteType = { match: /\/(thumb|full)$/, type: declared };
    for (const route of ["thumb", "full"]) {
      const res = await call({ method: "GET", url: api(`photos/PHOTO-0003/${route}`) });
      expect(res.statusCode, route).toBe(status);
      if (sentType) expect(res.headers["content-type"]).toBe(sentType);
      else expect(errorOf(res)).toMatchObject({ code: "APPLE_BRIDGE_ERROR", details: { reason: "contract" } });
    }
    // The route's own log lines reach the harness, so its "no name in a log line" sweep sees them.
    if (status === 502) expect(t.logged.some((l) => l.includes("bridge: image type refused"))).toBe(true);
  });

  it("a coded body, a missing type and a 206 are refused before a byte", async () => {
    await t.signedIn();
    stub.state.byteType = { match: /\/thumb$/, type: "image/png", encoding: "gzip" };
    expect((await call({ method: "GET", url: api("photos/PHOTO-0003/thumb") })).statusCode).toBe(502);
    stub.state.byteType = { match: /\/thumb$/, type: "" };
    expect((await call({ method: "GET", url: api("photos/PHOTO-0003/thumb") })).statusCode).toBe(502);
    stub.state.byteType = null;
    stub.state.partial = /\/(full|original)$/;
    for (const route of ["full", "original"]) expect(errorOf(await call({ method: "GET", url: api(`photos/PHOTO-0003/${route}`) }))).toMatchObject({ code: "APPLE_BRIDGE_ERROR", details: { reason: "contract" } });
  });

  it("the original is a download whatever its type; a photo without a full version is 404 photo", async () => {
    await t.signedIn();
    const res = await call({ method: "GET", url: api("photos/PHOTO-0005/original") });
    expect(res.headers).toMatchObject({ "content-type": "application/octet-stream", "content-security-policy": BYTE_POLICY, "x-content-type-options": "nosniff" });
    expect(res.headers["content-disposition"]).toBe(`attachment; filename="IMG_1004.MOV"; filename*=UTF-8''IMG_1004.MOV`);
    const none = await call({ method: "GET", url: api("photos/PHOTO-0002/full") });
    expect([none.statusCode, errorOf(none)]).toEqual([404, expect.objectContaining({ code: "APPLE_NOT_FOUND", details: { what: "photo" } })]);
    const unknown = await call({ method: "GET", url: api("photos/PHOTO-9999/original") });
    expect([unknown.statusCode, errorOf(unknown).details]).toEqual([404, { what: "photo" }]);
  });
});

describe("drive reads", () => {
  it("the top folder: Philotes' own name for it, folders first, every unknown field dropped", async () => {
    await t.signedIn();
    stub.state.drive.get(DRIVE.txt)!.extra = { shareUrl: "https://example.test/s/1", owner: "Synthetic Person" };
    const folder = await get("drive/items");
    expect(folder.path).toEqual([{ id: "root", name: "iCloud Drive" }]);
    expect([folder.stale, folder.truncated]).toEqual([false, false]);
    expect(folder.items.map((i: { kind: string }) => i.kind).slice(0, 2)).toEqual(["folder", "folder"]);
    expect(folder.items.find((i: { id: string }) => i.id === DRIVE.taxes)).toEqual({ id: DRIVE.taxes, name: "Synthetic Taxes", kind: "folder", size: null, modifiedAt: expect.any(String), ext: null, etag: etag(DRIVE.taxes), openedAt: null, expiresAt: null });
    expect(folder.items.find((i: { id: string }) => i.id === DRIVE.txt)).toEqual({ id: DRIVE.txt, name: "synthetic-notes.txt", kind: "file", size: stub.state.drive.get(DRIVE.txt)!.bytes!.length, modifiedAt: expect.any(String), ext: "txt", etag: etag(DRIVE.txt), openedAt: null, expiresAt: null });
    expect(JSON.stringify(folder)).not.toContain("shareUrl");
    expect(stub.calls.at(-1)?.query).toEqual({ parent: "root" });
  });

  it("a nested folder: the path from the top; an answer about another folder is refused", async () => {
    await t.signedIn();
    const inner = await get(`drive/items?parent=${enc(DRIVE.receipts)}`);
    expect(inner.path.map((s: { name: string }) => s.name)).toEqual(["iCloud Drive", "Synthetic Taxes", "Synthetic Receipts"]);
    stub.state.answerWith = { match: /^GET \/drive\/items$/, body: { items: [], path: [{ id: "root", name: "x" }, { id: DRIVE.empty, name: "y" }] } };
    const other = await call({ method: "GET", url: api(`drive/items?parent=${enc(DRIVE.taxes)}`) });
    expect([other.statusCode, errorOf(other).details]).toEqual([502, { reason: "contract" }]);
    const unknown = await call({ method: "GET", url: api("drive/items?parent=FOLDER::none") });
    stub.state.answerWith = null;
    const gone = await call({ method: "GET", url: api("drive/items?parent=FOLDER::none") });
    expect([unknown.statusCode, gone.statusCode, errorOf(gone).details]).toEqual([502, 404, { what: "folder" }]);
    expect((await call({ method: "GET", url: api("drive/items?parent=a%2Fb") })).statusCode).toBe(400);
  });

  it("a folder of 600 items keeps the first 500 and says so; items without an id or a kind are dropped and counted", async () => {
    await t.signedIn();
    const items = Array.from({ length: 600 }, (_, i) => ({ id: `FILE::x${i}`, name: `f${i}`, kind: "file", size: 1, etag: "e" }));
    items[0] = { id: "", name: "no id", kind: "file", size: 1, etag: "e" };
    items[1] = { id: "FILE::bad", name: "bad kind", kind: "package" as "file", size: 1, etag: "e" };
    stub.state.answerWith = { match: /^GET \/drive\/(items|recents|trash)$/, body: { items, path: [{ id: "root", name: "x" }] } };
    const folder = await get("drive/items");
    expect([folder.items.length, folder.truncated, folder.items[0].id]).toEqual([498, true, "FILE::x2"]);
    for (const list of ["drive/recents", "drive/trash"]) expect((await get(list)).truncated).toBe(true);
    expect(t.logged.some((l) => l.includes('"dropped":2'))).toBe(true);
  });

  it("Recents, Recently Deleted and storage; storage drops what it does not know", async () => {
    await t.signedIn();
    const recents = await get("drive/recents");
    expect(recents.items.map((i: { id: string; openedAt: string }) => [i.id, typeof i.openedAt])).toEqual([
      [DRIVE.txt, "string"],
      [DRIVE.pdf, "string"],
    ]);
    const trash = await get("drive/trash");
    expect(trash.items).toEqual([expect.objectContaining({ id: DRIVE.trashed, expiresAt: expect.any(String), openedAt: null })]);
    expect(await get("drive/storage")).toEqual({ usedBytes: 5_368_709_120, totalBytes: 53_687_091_200 });
    stub.state.storage = { usedBytes: -1, totalBytes: "many" };
    expect(await get("drive/storage")).toEqual({ usedBytes: null, totalBytes: null });
  });

  it("a list answer without its array is outside the contract, never an empty list", async () => {
    await t.signedIn();
    for (const [match, url, body] of [
      [/^GET \/drive\/(recents|trash)$/, "drive/recents", {}],
      [/^GET \/drive\/(recents|trash)$/, "drive/trash", { items: null }],
      [/^GET \/drive\/items$/, "drive/items", { path: [{ id: "root", name: "x" }] }],
      [/^GET \/photos$/, "photos", { nextCursor: null }],
      [/^GET \/photos\/counts$/, "photos/counts", { all: 1 }],
    ] as const) {
      stub.state.answerWith = { match, body };
      const res = await call({ method: "GET", url: api(url) });
      expect([url, res.statusCode, errorOf(res).details]).toEqual([url, 502, { reason: "contract" }]);
    }
    stub.state.answerWith = { match: /^GET \/drive\/recents$/, body: { items: [] } };
    expect((await get("drive/recents")).items).toEqual([]);
  });

  it("a long id (200 characters) reaches its route; a malformed one is 404 NOT_FOUND", async () => {
    await t.signedIn();
    const long = await call({ method: "GET", url: api(`drive/items/${enc(`FILE::${"é".repeat(120)}`)}/download`) });
    expect([long.statusCode, errorOf(long).code]).toEqual([404, "APPLE_NOT_FOUND"]);
    for (const id of ["..", "%01x", enc("a".repeat(257))]) {
      const res = await call({ method: "GET", url: api(`drive/items/${id}/download`) });
      expect(res.statusCode, id).toBe(404);
    }
  });
});

describe("downloads and byte streams", () => {
  // D5: whatever the bridge declares, a download is a neutral attachment, so neither SVG nor HTML can run.
  it.each([
    [DRIVE.txt, "synthetic-notes.txt"],
    [DRIVE.svg, "synthetic-drawing.svg"],
    [DRIVE.html, "synthetic-page.html"],
    [DRIVE.jpg, "synthetic-photo.jpg"],
  ])("%s is an attachment of type application/octet-stream", async (id, name) => {
    await t.signedIn();
    const res = await call({ method: "GET", url: api(`drive/items/${enc(id)}/download`) });
    expect(res.statusCode).toBe(200);
    expect(res.headers).toMatchObject({
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename="${name}"; filename*=UTF-8''${name}`,
      "x-content-type-options": "nosniff",
      "content-security-policy": BYTE_POLICY,
      "cache-control": "no-store",
    });
    expect(res.rawPayload.equals(stub.state.drive.get(id)!.bytes!)).toBe(true);
  });

  it("a hostile name becomes a safe one, in an ASCII and an RFC 5987 form, and is never logged", async () => {
    await t.signedIn();
    const res = await call({ method: "GET", url: api(`drive/items/${enc(DRIVE.hostile)}/download`) });
    const disposition = String(res.headers["content-disposition"]);
    expect(disposition).toMatch(/^attachment; filename="[\x20-\x7e]+"; filename\*=UTF-8''[A-Za-z0-9%._~-]+$/);
    const name = decodeURIComponent(disposition.split("UTF-8''")[1]!);
    expect(name).toBe("evil" + "txt.exe");
    expect(name).not.toMatch(/[/\\\p{Cc}\p{Cf}]/u);
    // Without a name, and with only the ASCII one.
    stub.state.drive.get(DRIVE.txt)!.disposition = null;
    expect((await call({ method: "GET", url: api(`drive/items/${enc(DRIVE.txt)}/download`) })).headers["content-disposition"]).toBe(`attachment; filename="file"; filename*=UTF-8''file`);
    stub.state.drive.get(DRIVE.txt)!.disposition = 'attachment; filename="..\\\\a.txt"';
    expect((await call({ method: "GET", url: api(`drive/items/${enc(DRIVE.txt)}/download`) })).headers["content-disposition"]).toBe(`attachment; filename="a.txt"; filename*=UTF-8''a.txt`);
    for (const line of t.logged) expect(line).not.toContain("evil");
    expect(HOSTILE_NAME).toContain("evil");
  });

  it("a folder is not downloadable; an unknown file is 404 item", async () => {
    await t.signedIn();
    expect(errorOf(await call({ method: "GET", url: api(`drive/items/${enc(DRIVE.taxes)}/download`) }))).toMatchObject({ code: "APPLE_BRIDGE_ERROR", details: { reason: "contract" } });
    expect(errorOf(await call({ method: "GET", url: api("drive/items/FILE::none/download") }))).toMatchObject({ code: "APPLE_NOT_FOUND", details: { what: "item" } });
  });

  it.each([
    ["download", `drive/items/${enc(DRIVE.pdf)}/download`],
    ["original", "photos/PHOTO-0003/original"],
    ["full", "photos/PHOTO-0003/full"],
    ["thumb", "photos/PHOTO-0003/thumb?size=m"],
  ])("a stream cut mid-way (%s) fails in the browser instead of ending short", async (_what, path) => {
    await t.signedIn();
    stub.state.cutBytes = /./;
    const cut = await fetchBytes(path);
    // The head (200) left with the first half; the end of the body is a failure, not a short file.
    expect(cut.status).toBe(200);
    expect(cut.body).toBeInstanceOf(Error);
    stub.state.cutBytes = null;
    stub.state.shortBytes = /./;
    const short = await fetchBytes(path);
    expect(short.body).toBeInstanceOf(Error);
  });

  it("a declared length over the cap is refused before a byte; an endless body is cut at the cap", async () => {
    await t.signedIn();
    BRIDGE_LIMITS.downloadMaxBytes = 100_000;
    stub.state.declareLength = { match: /download$/, length: "100001" };
    const declared = await call({ method: "GET", url: api(`drive/items/${enc(DRIVE.pdf)}/download`) });
    expect([declared.statusCode, errorOf(declared).details]).toEqual([502, { reason: "too_large" }]);
    stub.state.declareLength = null;
    stub.state.endlessBytes = /download$/;
    const endless = await fetchBytes(`drive/items/${enc(DRIVE.pdf)}/download`);
    expect(endless.body).toBeInstanceOf(Error);
    // A length that is not a decimal number is not passed on.
    stub.state.endlessBytes = null;
    stub.state.declareLength = { match: /thumb$/, length: "12, 12" };
    const odd = await call({ method: "GET", url: api("photos/PHOTO-0003/thumb") });
    expect([odd.statusCode, odd.headers["content-length"] === "12, 12"]).toEqual([200, false]);
  });

  it("the deadline covers the whole transfer: a stalled stream is cut, a bridge that never answers is 502 timeout", async () => {
    await t.signedIn();
    BRIDGE_LIMITS.downloadMs = 300;
    stub.state.stallBytes = /download$/;
    const stalled = await fetchBytes(`drive/items/${enc(DRIVE.pdf)}/download`);
    expect(stalled.body).toBeInstanceOf(Error);
    stub.state.stallBytes = null;
    stub.state.hang = /download$/;
    const hung = await call({ method: "GET", url: api(`drive/items/${enc(DRIVE.pdf)}/download`) });
    expect([hung.statusCode, errorOf(hung).details]).toEqual([502, { reason: "timeout" }]);
  });

  it("the browser going away stops the request to the bridge", async () => {
    await t.signedIn();
    stub.state.stallBytes = /original$/;
    const leave = new AbortController();
    const res = await fetch(`${await t.listen()}${api("photos/PHOTO-0003/original")}`, { headers: { cookie: t.cookie() }, signal: leave.signal });
    const reader = res.body!.getReader();
    expect((await reader.read()).value?.byteLength).toBeGreaterThan(0);
    leave.abort();
    await vi.waitFor(() => expect(stub.state.byteSignals.at(-1)?.aborted).toBe(true));
  });
});

describe("drive writes", () => {
  it("create a folder: the name trimmed and composed, one bridge call, 201 with the item", async () => {
    await t.signedIn();
    const res = await post("drive/folders", { parent: DRIVE.taxes, name: "  Synthetic Café " });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ kind: "folder", name: "Synthetic Café", size: null });
    expect(bridgeCalls()).toEqual(["POST /drive/folders"]);
    expect(stub.calls[0]!.body).toEqual({ parent: DRIVE.taxes, name: "Synthetic Café" });
    // The bridge never replaces a name (case ignored): the same create again changes nothing.
    const again = await post("drive/folders", { parent: DRIVE.taxes, name: "synthetic café" });
    expect([again.statusCode, errorOf(again).code]).toEqual([409, "APPLE_DRIVE_NAME_TAKEN"]);
    expect([...stub.state.drive.values()].filter((i) => i.name === "Synthetic Café")).toHaveLength(1);
  });

  it.each([[".hidden"], ["a/b"], ["a:b"], ["x".repeat(256)], ["é".repeat(128)], ["bell\u0007"], ["   "]])("the name %j is refused before the bridge", async (name) => {
    await t.signedIn();
    const res = await post("drive/folders", { parent: "root", name });
    expect([res.statusCode, errorOf(res).code]).toEqual([400, "VALIDATION_ERROR"]);
    if (name.trim()) expect(res.body).not.toContain(name.slice(0, 5));
    expect(stub.calls).toEqual([]);
  });

  it("rename, move, trash and restore each send the etag shown; a stale one is 409 APPLE_DRIVE_CHANGED and writes nothing", async () => {
    await t.signedIn();
    const shown = etag(DRIVE.txt);
    expect((await post(`drive/items/${enc(DRIVE.txt)}/rename`, { etag: shown, name: "synthetic-renamed.txt" })).statusCode).toBe(204);
    expect(stub.calls.at(-1)?.body).toEqual({ etag: shown, name: "synthetic-renamed.txt" });
    const stale = await post(`drive/items/${enc(DRIVE.txt)}/rename`, { etag: shown, name: "synthetic-other.txt" });
    expect([stale.statusCode, errorOf(stale).code]).toEqual([409, "APPLE_DRIVE_CHANGED"]);
    expect(stub.state.drive.get(DRIVE.txt)!.name).toBe("synthetic-renamed.txt");

    expect((await post(`drive/items/${enc(DRIVE.txt)}/move`, { etag: etag(DRIVE.txt), destination: DRIVE.taxes })).statusCode).toBe(204);
    expect(stub.state.drive.get(DRIVE.txt)!.parentId).toBe(DRIVE.taxes);
    expect((await post(`drive/items/${enc(DRIVE.txt)}/trash`, { etag: etag(DRIVE.txt) })).statusCode).toBe(204);
    expect((await get("drive/trash")).items.map((i: { id: string }) => i.id)).toContain(DRIVE.txt);
    expect((await post(`drive/trash/${enc(DRIVE.txt)}/restore`, { etag: etag(DRIVE.txt) })).statusCode).toBe(204);
    expect(stub.state.drive.get(DRIVE.txt)!.trashedAt).toBeNull();
    const writes = stub.calls.filter((c) => c.method === "POST").map((c) => c.path);
    expect(writes).toEqual([`/drive/items/${DRIVE.txt}/rename`, `/drive/items/${DRIVE.txt}/rename`, `/drive/items/${DRIVE.txt}/move`, `/drive/items/${DRIVE.txt}/trash`, `/drive/trash/${DRIVE.txt}/restore`]);
  });

  it("move: a bad destination is a form error, an unknown one 404 item; restore over a taken name is 409", async () => {
    await t.signedIn();
    const into = await post(`drive/items/${enc(DRIVE.taxes)}/move`, { etag: etag(DRIVE.taxes), destination: DRIVE.receipts });
    expect([into.statusCode, errorOf(into)]).toEqual([400, expect.objectContaining({ code: "VALIDATION_ERROR", details: { issues: [expect.objectContaining({ path: "destination" })] } })]);
    const nowhere = await post(`drive/items/${enc(DRIVE.txt)}/move`, { etag: etag(DRIVE.txt), destination: "FOLDER::none" });
    expect([nowhere.statusCode, errorOf(nowhere).details]).toEqual([404, { what: "item" }]);
    stub.state.drive.get(DRIVE.txt)!.name = "synthetic-old.txt";
    const clash = await post(`drive/trash/${enc(DRIVE.trashed)}/restore`, { etag: etag(DRIVE.trashed) });
    expect([clash.statusCode, errorOf(clash).code]).toEqual([409, "APPLE_DRIVE_NAME_TAKEN"]);
    expect(stub.state.drive.get(DRIVE.trashed)!.trashedAt).not.toBeNull();
  });

  // What a Drive write answer means: "nothing written" or "it may have happened".
  it.each([
    ["changed", 409, 409, "APPLE_DRIVE_CHANGED"],
    ["name_taken", 409, 409, "APPLE_DRIVE_NAME_TAKEN"],
    ["bad_name", 400, 400, "VALIDATION_ERROR"],
    ["bad_destination", 400, 400, "VALIDATION_ERROR"],
    ["refused", 409, 502, "APPLE_REFUSED"],
    ["unconfirmed", 504, 504, "APPLE_UNCONFIRMED"],
    ["busy", 503, 503, "APPLE_UNAVAILABLE"],
    ["apple_busy", 503, 503, "APPLE_UNAVAILABLE"],
    ["apple_timeout", 504, 504, "APPLE_UNCONFIRMED"],
    ["apple_error", 502, 504, "APPLE_UNCONFIRMED"],
    ["apple_unreachable", 502, 504, "APPLE_UNCONFIRMED"],
    ["apple_unavailable", 503, 504, "APPLE_UNCONFIRMED"],
    ["store_failed", 503, 504, "APPLE_UNCONFIRMED"],
    ["unavailable", 409, 409, "APPLE_NOT_OFFERED"],
    ["not_offered", 503, 409, "APPLE_NOT_OFFERED"],
    ["not_connected", 409, 409, "APPLE_SIGNED_OUT"],
    ["not_synced", 409, 409, "APPLE_NOT_SYNCED"],
    ["not_found", 404, 404, "APPLE_NOT_FOUND"],
    ["too_large", 413, 413, "PAYLOAD_TOO_LARGE"],
    ["bad_body", 400, 502, "APPLE_BRIDGE_ERROR"],
  ])("a write answered %s (%i) → %i %s", async (code, bridgeStatus, status, philotes) => {
    await t.signedIn();
    stub.state.failWith = { match: /^POST \/drive\//, status: bridgeStatus, error: code };
    const res = await post(`drive/items/${enc(DRIVE.txt)}/trash`, { etag: etag(DRIVE.txt) });
    expect([res.statusCode, errorOf(res).code]).toEqual([status, philotes]);
    expect(res.body).not.toContain("stub detail");
    // The same codes on a read mean nothing was asked to change.
    if (code === "apple_timeout") {
      stub.state.failWith = { match: /^GET \/drive\/recents$/, status: bridgeStatus, error: code };
      expect(errorOf(await call({ method: "GET", url: api("drive/recents") })).code).toBe("APPLE_UNAVAILABLE");
    }
  });

  it("a write Apple did that the bridge could not confirm is 504; trying the create again is safe (name taken)", async () => {
    await t.signedIn();
    stub.state.writeUnconfirmed = /^POST \/drive\/folders$/;
    const first = await post("drive/folders", { parent: "root", name: "Synthetic Plans" });
    expect([first.statusCode, errorOf(first).code]).toEqual([504, "APPLE_UNCONFIRMED"]);
    stub.state.writeUnconfirmed = null;
    const again = await post("drive/folders", { parent: "root", name: "Synthetic Plans" });
    expect(errorOf(again).code).toBe("APPLE_DRIVE_NAME_TAKEN");
    expect([...stub.state.drive.values()].filter((i) => i.name === "Synthetic Plans")).toHaveLength(1);
  });

  it("Philotes' own deadline on a write is 504 APPLE_UNCONFIRMED, after one call, never retried", async () => {
    await t.signedIn();
    BRIDGE_LIMITS.driveWriteMs = 200;
    stub.state.writeThenHang = /^POST \/drive\/items\/.+\/rename$/;
    const res = await post(`drive/items/${enc(DRIVE.pdf)}/rename`, { etag: etag(DRIVE.pdf), name: "synthetic-x.pdf" });
    expect([res.statusCode, errorOf(res).code]).toEqual([504, "APPLE_UNCONFIRMED"]);
    expect(bridgeCalls()).toEqual([`POST /drive/items/${DRIVE.pdf}/rename`]);
  });

  // Which failures say "nothing was sent" (502 unreachable) and which say "it may have happened" (504), on all five JSON writes.
  const WRITES: [string, () => Promise<{ statusCode: number; json(): { error: { code: string; details?: unknown } } }>][] = [
    ["create folder", () => post("drive/folders", { parent: "root", name: "Synthetic Plans" })],
    ["rename", () => post(`drive/items/${enc(DRIVE.pdf)}/rename`, { etag: etag(DRIVE.pdf), name: "synthetic-x.pdf" })],
    ["move", () => post(`drive/items/${enc(DRIVE.txt)}/move`, { etag: etag(DRIVE.txt), destination: DRIVE.taxes })],
    ["trash", () => post(`drive/items/${enc(DRIVE.txt)}/trash`, { etag: etag(DRIVE.txt) })],
    ["restore", () => post(`drive/trash/${enc(DRIVE.trashed)}/restore`, { etag: etag(DRIVE.trashed) })],
  ];
  const WRITE_FAILURES: [string, (s: typeof stub.state) => void, number, string][] = [
    ["connection refused", (s) => void (s.networkError = /./), 502, "APPLE_BRIDGE_UNREACHABLE"],
    ["a redirect (never followed)", (s) => void (s.redirect = /./), 502, "APPLE_BRIDGE_UNREACHABLE"],
    ["a route the bridge lacks", (s) => void (s.missingRoute = /./), 502, "APPLE_BRIDGE_ERROR"],
    ["a connection reset after the request went out", (s) => void (s.resetError = /./), 504, "APPLE_UNCONFIRMED"],
    ["a 2xx that is not JSON", (s) => void (s.nonJson = /./), 504, "APPLE_UNCONFIRMED"],
    ["a 2xx that carries an error", (s) => void (s.okWithError = /./), 504, "APPLE_UNCONFIRMED"],
    ["a 5xx that is a proxy's own page", (s) => void (s.htmlFailure = /./), 504, "APPLE_UNCONFIRMED"],
    ["a 2xx cut by the size cap", (s) => void (s.oversize = /./), 504, "APPLE_UNCONFIRMED"],
  ];
  describe.each(WRITES)("a failed %s", (_name, send) => {
    it.each(WRITE_FAILURES)("%s → %i %s", async (_what, arrange, status, code) => {
      await t.signedIn();
      arrange(stub.state);
      const res = await send();
      expect([res.statusCode, res.json().error.code]).toEqual([status, code]);
    });
  });

  it("a created folder answered with another name or kind is outside the contract", async () => {
    await t.signedIn();
    stub.state.answerWith = { match: /^POST \/drive\/folders$/, body: { item: { id: "FOLDER::x", name: "Synthetic Other", kind: "folder", etag: "e" } } };
    expect(errorOf(await post("drive/folders", { parent: "root", name: "Synthetic Plans" }))).toMatchObject({ code: "APPLE_BRIDGE_ERROR", details: { reason: "contract" } });
    stub.state.answerWith = { match: /^POST \/drive\/folders$/, body: { item: { id: "FILE::x", name: "Synthetic Plans", kind: "file", etag: "e" } } };
    expect(errorOf(await post("drive/folders", { parent: "root", name: "Synthetic Plans" })).code).toBe("APPLE_BRIDGE_ERROR");
  });
});

describe("upload", () => {
  const NAME = "synthetic-upload ção.bin";
  const headers = (more: Record<string, string> = {}) => ({ "content-type": "application/octet-stream", "x-philotes-file-name": enc(NAME), ...more });

  it("is streamed: the bridge sees the first bytes before the browser has sent the rest; 201 with the item", async () => {
    await t.signedIn();
    const first = Buffer.alloc(64 * 1024, 1);
    const rest = Buffer.alloc(32 * 1024, 2);
    const body = new PassThrough();
    const seen = new Promise<number>((resolve) => {
      stub.state.onUploadChunk = resolve;
    });
    const pending = call({ method: "POST", url: api(`drive/upload?parent=${enc(DRIVE.taxes)}`), headers: headers({ "content-length": String(first.length + rest.length) }), payload: body });
    body.write(first);
    // The rest is not sent until the bridge has bytes in hand: a buffering server would never get here.
    expect(await seen).toBeGreaterThan(0);
    body.end(rest);
    const res = await pending;
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ kind: "file", name: NAME, size: first.length + rest.length });
    expect(stub.state.uploads).toHaveLength(1);
    expect(stub.state.uploads[0]!.bytes.equals(Buffer.concat([first, rest]))).toBe(true);
    expect(bridgeCalls()).toEqual(["POST /drive/upload"]);
    const sent = stub.calls.at(-1)!;
    expect([sent.path, sent.query, sent.headers["content-length"], sent.headers["content-type"]]).toEqual(["/drive/upload", { parent: DRIVE.taxes, name: NAME }, String(first.length + rest.length), "application/octet-stream"]);
  });

  it("refuses before any byte reaches the bridge: no length, too large, wrong type, a bad name or parent", async () => {
    await t.signedIn();
    const cases: Array<[Record<string, string>, string, number, string]> = [
      [headers({ "content-length": "50000001" }), "root", 413, "PAYLOAD_TOO_LARGE"],
      [headers({ "content-length": "0" }), "root", 400, "VALIDATION_ERROR"],
      [headers({ "content-length": "3", "content-type": "application/json" }), "root", 400, "VALIDATION_ERROR"],
      [headers({ "content-length": "3", "x-philotes-file-name": "%E0%A4%A" }), "root", 400, "VALIDATION_ERROR"],
      [headers({ "content-length": "3", "x-philotes-file-name": "%C0%AE" }), "root", 400, "VALIDATION_ERROR"],
      [headers({ "content-length": "3", "x-philotes-file-name": "a%2Fb" }), "root", 400, "VALIDATION_ERROR"],
      [headers({ "content-length": "3", "x-philotes-file-name": ".env" }), "root", 400, "VALIDATION_ERROR"],
      [{ "content-type": "application/octet-stream", "content-length": "3" }, "root", 400, "VALIDATION_ERROR"],
      [headers({ "content-length": "3" }), "a%2Fb", 400, "VALIDATION_ERROR"],
    ];
    for (const [h, parent, status, code] of cases) {
      const res = await call({ method: "POST", url: api(`drive/upload?parent=${parent}`), headers: h, payload: "abc" });
      expect([res.statusCode, errorOf(res).code], JSON.stringify(h)).toEqual([status, code]);
    }
    const big = await call({ method: "POST", url: api("drive/upload?parent=root"), headers: headers({ "content-length": "50000001" }), payload: "abc" });
    expect(errorOf(big).details).toEqual({ max: 50_000_000 });
    // Without a length at all (a chunked body).
    const chunked = new PassThrough();
    chunked.end("abc");
    const none = await call({ method: "POST", url: api("drive/upload?parent=root"), headers: headers({ "transfer-encoding": "chunked" }), payload: chunked });
    expect([none.statusCode, errorOf(none).code]).toEqual([400, "VALIDATION_ERROR"]);
    expect(stub.calls).toEqual([]);
  });

  it("more bytes than announced never reach the bridge as a complete file", async () => {
    await t.signedIn();
    const body = new PassThrough();
    body.end("abcdef");
    // A real HTTP parser stops at the announced length; an injected body does not, and the count cuts the connection.
    const res = await call({ method: "POST", url: api("drive/upload?parent=root"), headers: headers({ "content-length": "3" }), payload: body }).catch((error: unknown) => error as Error);
    if (!(res instanceof Error) && res.statusCode === 201) expect(stub.state.uploads.map((u) => u.bytes.toString())).toEqual(["abc"]);
    else {
      expect(String(res instanceof Error ? res.name : res.statusCode)).toMatch(/StreamLengthError|^5\d\d$/);
      expect(stub.state.uploads).toEqual([]);
    }
  });

  it("a browser that goes away mid-body leaves nothing stored", async () => {
    await t.signedIn();
    const base = new URL(await t.listen());
    const arrived = new Promise<void>((resolve) => {
      stub.state.onUploadChunk = () => resolve();
    });
    const req = httpRequest({ host: base.hostname, port: base.port, method: "POST", path: api("drive/upload?parent=root"), headers: { ...headers({ "content-length": "200000" }), cookie: t.cookie(), "x-philotes-request": "1" } });
    req.on("error", () => undefined);
    req.write(Buffer.alloc(100_000));
    await arrived;
    req.destroy();
    await vi.waitFor(() => expect(stub.calls.at(-1)?.path).toBe("/drive/upload"));
    await new Promise((r) => setTimeout(r, 100));
    expect(stub.state.uploads).toEqual([]);
    expect([...stub.state.drive.values()].some((i) => i.name === NAME)).toBe(false);
  });

  it("a stalled browser is cut: 502 timeout, nothing stored", async () => {
    await t.signedIn();
    BRIDGE_LIMITS.uploadStallMs = 200;
    const body = new PassThrough();
    const pending = call({ method: "POST", url: api("drive/upload?parent=root"), headers: headers({ "content-length": "10" }), payload: body });
    body.write("abcde");
    const res = await pending;
    body.destroy();
    expect([res.statusCode, errorOf(res).details]).toEqual([502, { reason: "timeout" }]);
    expect(stub.state.uploads).toEqual([]);
  });

  it("an upload, after its last byte: a proxy's own 5xx page or a reset is 504; a missing route is still 502", async () => {
    await t.signedIn();
    const up = () => call({ method: "POST", url: api("drive/upload?parent=root"), headers: headers({ "content-length": "3" }), payload: "abc" });
    for (const [arrange, status, code] of [
      [(s: typeof stub.state) => void (s.htmlFailure = /^POST \/drive\/upload$/), 504, "APPLE_UNCONFIRMED"],
      [(s: typeof stub.state) => void (s.missingRoute = /^POST \/drive\/upload$/), 502, "APPLE_BRIDGE_ERROR"],
    ] as const) {
      stub.reset();
      await t.signedIn();
      arrange(stub.state);
      const res = await up();
      expect([res.statusCode, errorOf(res).code]).toEqual([status, code]);
    }
  });

  it("no answer after the last byte is 504 APPLE_UNCONFIRMED (the file may be there)", async () => {
    await t.signedIn();
    BRIDGE_LIMITS.uploadAnswerMs = 200;
    stub.state.writeThenHang = /^POST \/drive\/upload$/;
    const res = await call({ method: "POST", url: api("drive/upload?parent=root"), headers: headers({ "content-length": "3" }), payload: "abc" });
    expect([res.statusCode, errorOf(res).code]).toEqual([504, "APPLE_UNCONFIRMED"]);
    expect(stub.state.uploads).toHaveLength(1);
  });

  it("a taken name is 409 and replaces nothing; an answer with another size is outside the contract", async () => {
    await t.signedIn();
    const res = await call({ method: "POST", url: api("drive/upload?parent=root"), headers: headers({ "content-length": "3", "x-philotes-file-name": "SYNTHETIC-NOTES.TXT" }), payload: "abc" });
    expect([res.statusCode, errorOf(res).code]).toEqual([409, "APPLE_DRIVE_NAME_TAKEN"]);
    expect(res.body.toLowerCase()).not.toContain("synthetic");
    expect(stub.state.uploads).toEqual([]);
    stub.state.answerWith = { match: /^POST \/drive\/upload$/, body: { item: { id: "FILE::x", name: NAME, kind: "file", size: 2, etag: "e" } } };
    const other = await call({ method: "POST", url: api("drive/upload?parent=root"), headers: headers({ "content-length": "3" }), payload: "abc" });
    expect(errorOf(other)).toMatchObject({ code: "APPLE_BRIDGE_ERROR", details: { reason: "contract" } });
  });
});

describe("what each route answers in each session state (D6)", () => {
  const OK = 200;
  type Row = { name: string; method: "GET" | "POST"; url: string; payload?: unknown; prepare?: () => void };
  const routes: Row[] = [
    { name: "photo counts", method: "GET", url: "photos/counts" },
    { name: "photo page", method: "GET", url: "photos" },
    { name: "album page", method: "GET", url: "photos/albums/ALBUM-FAMILY" },
    { name: "cached thumbnail", method: "GET", url: "photos/PHOTO-0003/thumb", prepare: () => stub.state.thumbCached.add("PHOTO-0003") },
    { name: "thumbnail", method: "GET", url: "photos/PHOTO-0004/thumb" },
    { name: "full", method: "GET", url: "photos/PHOTO-0003/full" },
    { name: "original", method: "GET", url: "photos/PHOTO-0003/original" },
    { name: "opened folder", method: "GET", url: "drive/items", prepare: () => stub.state.driveOpened.add("root") },
    { name: "folder", method: "GET", url: `drive/items?parent=${enc(DRIVE.taxes)}` },
    { name: "recents", method: "GET", url: "drive/recents" },
    { name: "trash", method: "GET", url: "drive/trash" },
    { name: "download", method: "GET", url: `drive/items/${enc(DRIVE.pdf)}/download` },
    { name: "storage", method: "GET", url: "drive/storage" },
    { name: "create", method: "POST", url: "drive/folders", payload: { parent: "root", name: "Synthetic New" } },
    { name: "rename", method: "POST", url: `drive/items/${enc(DRIVE.pdf)}/rename`, payload: { etag: "e-001B-1", name: "synthetic-y.pdf" } },
    { name: "trash it", method: "POST", url: `drive/items/${enc(DRIVE.jpg)}/trash`, payload: { etag: "e-001C-1" } },
  ];
  const SIGNED_OUT = "APPLE_SIGNED_OUT";
  const NOT_SYNCED = "APPLE_NOT_SYNCED";
  // The contract's table: the bridge's copy answers lists in every state that still has one; bytes Apple must give,
  // Recents, Recently Deleted, storage and every write need a live session.
  const away: Record<string, number | string> = {
    "photo counts": OK,
    "photo page": OK,
    "album page": OK,
    "cached thumbnail": OK,
    thumbnail: SIGNED_OUT,
    full: SIGNED_OUT,
    original: SIGNED_OUT,
    "opened folder": OK,
    folder: SIGNED_OUT,
    recents: SIGNED_OUT,
    trash: SIGNED_OUT,
    download: SIGNED_OUT,
    storage: SIGNED_OUT,
    create: SIGNED_OUT,
    rename: SIGNED_OUT,
    "trash it": SIGNED_OUT,
  };
  const noCopy = Object.fromEntries(routes.map((r) => [r.name, r.name === "storage" ? SIGNED_OUT : NOT_SYNCED]));
  const cases: Array<[string, SessionState, boolean, Record<string, number | string>]> = [
    ["alive", "alive", true, Object.fromEntries(routes.map((r) => [r.name, OK]))],
    ["away", "away", true, away],
    ["needs_code", "needs_code", true, away],
    ["needs_sign_in", "needs_sign_in", true, away],
    ["awaiting_code with a copy", "awaiting_code", true, away],
    ["awaiting_code without a copy", "awaiting_code", false, noCopy],
    ["signed_out", "signed_out", false, noCopy],
  ];

  it.each(cases)("%s", async (_name, session, copy, expected) => {
    await t.signedIn();
    stub.state.session = session;
    if (!copy) stub.state.synced = { reminders: false, notes: false, drive: false, photos: false };
    const before = JSON.stringify([...stub.state.drive.values()]);
    const seen: Record<string, number | string> = {};
    for (const route of routes) {
      route.prepare?.();
      const res = await call({ method: route.method, url: api(route.url), payload: route.payload as never });
      seen[route.name] = res.statusCode < 300 ? OK : errorOf(res).code;
      if (route.name === "opened folder" && res.statusCode === OK) expect(res.json().stale, route.name).toBe(session !== "alive");
    }
    expect(seen).toEqual(expected);
    // Outside a live session no write reached the bridge's copy of the Drive.
    if (session !== "alive") expect(JSON.stringify([...stub.state.drive.values()])).toBe(before);
  });

  it("before the first Drive or Photos pass every route but storage is APPLE_NOT_SYNCED; without Drive, APPLE_NOT_OFFERED", async () => {
    await t.signedIn();
    stub.state.synced.drive = false;
    stub.state.synced.photos = false;
    for (const route of routes) {
      const res = await call({ method: route.method, url: api(route.url), payload: route.payload as never });
      expect(res.statusCode < 300 ? OK : errorOf(res).code, route.name).toBe(route.name === "storage" ? OK : NOT_SYNCED);
    }
    stub.state.offered.drive = false;
    expect(errorOf(await call({ method: "GET", url: api("drive/recents") })).code).toBe("APPLE_NOT_OFFERED");
  });

  it("an upload outside a live session stores nothing", async () => {
    await t.signedIn();
    stub.state.session = "away";
    const res = await call({ method: "POST", url: api("drive/upload?parent=root"), headers: { "content-type": "application/octet-stream", "x-philotes-file-name": "synthetic.bin", "content-length": "3" }, payload: "abc" });
    expect(errorOf(res).code).toBe(SIGNED_OUT);
    stub.state.session = "signed_out";
    stub.state.synced.drive = false;
    const out = await call({ method: "POST", url: api("drive/upload?parent=root"), headers: { "content-type": "application/octet-stream", "x-philotes-file-name": "synthetic.bin", "content-length": "3" }, payload: "abc" });
    expect(errorOf(out).code).toBe(NOT_SYNCED);
    expect(stub.state.uploads).toEqual([]);
  });

  it("the status offers Drive and Photos and reads their sync lines", async () => {
    await t.signedIn();
    stub.state.synced.photos = false;
    const status = await get("status");
    expect(status.offered).toEqual({ reminders: true, notes: true, drive: true, photos: true });
    expect(status.sync.drive).toMatchObject({ phase: "ready", pending: 0, refused: 0 });
    expect(status.sync.photos).toMatchObject({ phase: "first_sync" });
    stub.state.offered.photos = false;
    expect((await get("status")).offered.photos).toBe(false);
  });
});
