// Apple Reminders and Notes through the stub bridge: shapes, dates, etags, idempotent creates, conflicts, filing,
// read-only notes and the "no answer" outcomes. The shared harness checks secrets, origin, owner header and that no
// forbidden route (permanent delete, save, attachments, folders, Drive, Photos) was ever asked.
import { describe, expect, it } from "vitest";
import { BRIDGE_LIMITS } from "../../bridge/client.js";
import { toReminderId } from "../../bridge/reminderIds.js";
import { account } from "../../db/schema.js";
import { note, TRASH_FOLDER, useBridgeTest } from "../../test/bridgeStub.js";

const t = useBridgeTest();
const { stub, call } = t;

const R1 = toReminderId("Reminder/0001");
const R2 = toReminderId("Reminder/0002");
const R3 = toReminderId("Reminder/0003");
const SUB = toReminderId("Reminder/0005");
const NOTE_ID = "0A1B2C3D-4E5F-4A6B-8C7D-0E1F2A3B4C5D";
const CLIENT_REF = "6f1c2d3e-4a5b-4c6d-8e7f-901234567890";

const get = async (url: string) => {
  const res = await call({ method: "GET", url: `/api/v1/apple/${url}` });
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
};
const bridgeCalls = (method: string) => stub.calls.filter((c) => c.method === method).map((c) => c.path);

describe("every data route", () => {
  const reads = ["reminders/lists", "reminders", `reminders/${R1}`, "notes/folders", "notes", "notes/N-PLAIN"];
  const writes = [
    { method: "POST" as const, url: "reminders", payload: { clientRef: CLIENT_REF, listId: "list-home", title: "x" } },
    { method: "PATCH" as const, url: `reminders/${R1}`, payload: { baseEtag: "v1-13-1", completed: true } },
    { method: "DELETE" as const, url: `reminders/${R1}?etag=v1-13-1` },
    { method: "POST" as const, url: "notes", payload: { id: NOTE_ID, text: "x" } },
    { method: "POST" as const, url: "notes/N-PLAIN/move", payload: { folder: "F-RECIPES" } },
    { method: "POST" as const, url: "notes/N-PLAIN/trash" },
    { method: "POST" as const, url: "notes/N-TRASHED/restore", payload: {} },
  ];

  it("answers 409 APPLE_NOT_SYNCED before the bridge's first copy, and the status says first_sync", async () => {
    await t.signedIn();
    stub.state.synced = { reminders: false, notes: false, drive: false, photos: false };
    for (const url of reads) {
      const res = await call({ method: "GET", url: `/api/v1/apple/${url}` });
      expect(res.statusCode, url).toBe(409);
      expect(res.json().error.code, url).toBe("APPLE_NOT_SYNCED");
    }
    for (const w of writes) {
      const res = await call({ method: w.method, url: `/api/v1/apple/${w.url}`, payload: w.payload });
      expect(res.statusCode, w.url).toBe(409);
      expect(res.json().error.code, w.url).toBe("APPLE_NOT_SYNCED");
    }
    const s = await get("status");
    expect([s.sync.reminders.phase, s.sync.notes.phase]).toEqual(["first_sync", "first_sync"]);
  });

  // What a write answers in each session state (the contract's table). The bridge keeps a reminder write in its
  // copy and sends it to Apple after the next sign-in; a note write goes to Apple within the request, so the
  // bridge refuses it and Philotes passes that on as 409 APPLE_SIGNED_OUT.
  it.each(["away", "needs_code", "needs_sign_in", "awaiting_code"] as const)("with the session %s reads the bridge's last copy, keeps reminder writes and refuses note writes", async (session) => {
    await t.signedIn();
    stub.state.session = session;
    for (const url of reads) await get(url);
    for (const w of writes) {
      const res = await call({ method: w.method, url: `/api/v1/apple/${w.url}`, payload: w.payload });
      if (w.url.startsWith("reminders")) {
        // The DELETE carries the etag the PATCH before it just replaced: kept writes still check versions.
        if (w.method === "DELETE") expect(res.json().error.code, w.url).toBe("APPLE_REMINDER_CHANGED");
        else expect(res.statusCode, w.url).toBeLessThan(300);
      } else {
        expect(res.statusCode, w.url).toBe(409);
        expect(res.json().error.code, w.url).toBe("APPLE_SIGNED_OUT");
      }
    }
  });

  it("after a sign-out the copy is gone: reads and writes alike are APPLE_NOT_SYNCED", async () => {
    await t.signedIn();
    expect((await call({ method: "POST", url: "/api/v1/apple/sign-out" })).statusCode).toBe(204);
    for (const w of writes) {
      const res = await call({ method: w.method, url: `/api/v1/apple/${w.url}`, payload: w.payload });
      expect(res.json().error.code, w.url).toBe("APPLE_NOT_SYNCED");
    }
  });

  it("an unknown or malformed id is 404", async () => {
    await t.signedIn();
    for (const url of ["reminders/not*base64", "notes/..", "notes/a%2Fb"]) {
      const res = await call({ method: "GET", url: `/api/v1/apple/${url}` });
      expect(res.statusCode, url).toBe(404);
      expect(res.json().error.code, url).toBe("NOT_FOUND");
    }
    const unknown = await call({ method: "GET", url: `/api/v1/apple/reminders/${toReminderId("Reminder/none")}` });
    expect(unknown.json().error).toMatchObject({ code: "APPLE_NOT_FOUND", details: { what: "reminder" } });
    // Decodes to a comma: never asked of the bridge.
    const comma = await call({ method: "GET", url: `/api/v1/apple/reminders/${toReminderId("a,b")}` });
    expect(comma.json().error.code).toBe("APPLE_NOT_FOUND");
    expect(stub.calls.filter((c) => c.path.includes(","))).toEqual([]);
  });
});

describe("reminders", () => {
  it("lists: colour, counts and flags through the allow-list; unknown fields and items without an id dropped", async () => {
    await t.signedIn();
    stub.state.lists.push({ id: 42, name: "no id" }, { id: "list-x", name: "<b>X</b>", color: "#ABCDEF", count: -3, smart: "yes", isDefault: 1, secret: "s" });
    const { items } = await get("reminders/lists");
    expect(items).toEqual([
      { id: "list-home", name: "Home", color: "#ff2968", openCount: 4, smart: false, isDefault: true },
      { id: "list-trip", name: "Trip", color: null, openCount: 2, smart: false, isDefault: false },
      { id: "smart-urgent", name: "Urgent", color: null, openCount: 1, smart: true, isDefault: false },
      { id: "list-x", name: "<b>X</b>", color: "#abcdef", openCount: 0, smart: false, isDefault: false },
    ]);
    expect(t.logged.some((l) => l.includes('"dropped":1'))).toBe(true);
  });

  it("a page carries etags from one batch call; subtasks have none and cannot be edited", async () => {
    await t.signedIn();
    stub.state.reminders.get("Reminder/0002")!.extra = { title: "<script>alert(1)</script>", sectionId: "s1", secret: "drop me" };
    const page = await get("reminders?view=all&q=");
    expect(bridgeCalls("GET")).toEqual(["/reminders", "/reminders/batch"]);
    const listCall = stub.calls[0]!;
    expect(listCall.query).toEqual({ view: "all", limit: "50" });
    expect(stub.calls[1]!.query.ids!.split(",").sort()).toEqual(["Reminder/0001", "Reminder/0002", "Reminder/0003", "Reminder/0004"]);
    const byId = new Map(page.items.map((r: { id: string }) => [r.id, r]));
    const sub = byId.get(SUB) as Record<string, unknown>;
    expect(sub).toMatchObject({ parentId: toReminderId("Reminder/0004"), etag: null, editable: false });
    const two = byId.get(R2) as Record<string, unknown>;
    expect(two.title).toBe("<script>alert(1)</script>");
    expect(Object.keys(two).sort()).toEqual(["completed", "completedAt", "dueDate", "dueTime", "editable", "etag", "flagged", "hasSubtasks", "id", "listId", "notes", "overdue", "parentId", "priority", "recurring", "title"]);
    expect(byId.get(R3)).toMatchObject({ recurring: true, editable: true });
    expect(page.nextCursor).toBeNull();
  });

  it("an empty page asks no batch; a reminder the batch lists as missing has no etag", async () => {
    await t.signedIn();
    expect((await get("reminders?view=flagged&list=list-trip")).items).toEqual([]);
    expect(bridgeCalls("GET")).toEqual(["/reminders"]);
    stub.state.answerWith = { match: /^GET \/reminders\/batch$/, body: { items: [], missing: ["Reminder/0001"] } };
    const page = await get("reminders?list=list-home");
    expect(page.items.every((r: { etag: unknown; editable: boolean }) => r.etag === null && !r.editable)).toBe(true);
  });

  it("pages with the bridge's cursor; a stale cursor is 400 on cursor", async () => {
    await t.signedIn();
    for (let i = 0; i < 60; i++) stub.state.reminders.set(`Reminder/x${i}`, { ...stub.state.reminders.get("Reminder/0001")!, id: `Reminder/x${i}` });
    const first = await get("reminders");
    expect(first.items).toHaveLength(50);
    expect(first.nextCursor).toBe("v1:50");
    expect((await get(`reminders?cursor=${first.nextCursor}`)).items.length).toBeGreaterThan(0);
    const stale = await call({ method: "GET", url: "/api/v1/apple/reminders?cursor=nope" });
    expect(stale.statusCode).toBe(400);
    expect(stale.json().error.details.issues[0].path).toBe("cursor");
  });

  it.each([
    // [timezone, bridge due, allDay, dueDate, dueTime]
    ["America/Los_Angeles", "2026-07-15T00:00:00Z", true, "2026-07-15", null],
    ["Pacific/Kiritimati", "2026-07-15T00:00:00Z", true, "2026-07-15", null],
    ["America/Sao_Paulo", "2026-07-15T13:30:00Z", false, "2026-07-15", "10:30"],
    ["Asia/Tokyo", "2026-07-15T18:00:00Z", false, "2026-07-16", "03:00"],
  ])("dates in %s: %s (all day %s) → %s %s", async (timezone, due, allDay, dueDate, dueTime) => {
    await t.signedIn();
    await t.ctx.db.update(account).set({ timezone });
    Object.assign(stub.state.reminders.get("Reminder/0001")!, { due, allDay });
    const one = await get(`reminders/${R1}`);
    expect([one.dueDate, one.dueTime]).toEqual([dueDate, dueTime]);
  });

  it.each([
    [0, "none"],
    [1, "high"],
    [3, "high"],
    [5, "medium"],
    [7, "low"],
    [9, "low"],
    [12, "none"],
    [2.5, "none"],
  ])("priority %s reads as %s", async (priority, read) => {
    await t.signedIn();
    stub.state.reminders.get("Reminder/0001")!.priority = priority;
    expect((await get(`reminders/${R1}`)).priority).toBe(read);
  });

  it("overdue: open and before now; all-day before today in the account zone", async () => {
    await t.signedIn();
    Object.assign(stub.state.reminders.get("Reminder/0001")!, { due: "2020-01-01T00:00:00Z", allDay: true });
    Object.assign(stub.state.reminders.get("Reminder/0002")!, { due: "2099-01-01T10:00:00Z" });
    expect((await get(`reminders/${R1}`)).overdue).toBe(true);
    expect((await get(`reminders/${R2}`)).overdue).toBe(false);
    stub.state.reminders.get("Reminder/0001")!.completedAt = "2020-01-02T00:00:00Z";
    expect((await get(`reminders/${R1}`)).overdue).toBe(false);
  });

  it("the detail lists subtasks read only", async () => {
    await t.signedIn();
    const parent = await get(`reminders/${toReminderId("Reminder/0004")}`);
    expect(parent).toMatchObject({ hasSubtasks: true, editable: true, subtasks: [{ id: SUB, editable: false, etag: null }] });
  });

  it.each([
    ["no due", undefined, { priority: 0 }],
    ["all day", { date: "2026-08-01", time: null }, { dueAt: "2026-08-01", allDay: true, priority: 0 }],
    ["timed in the account zone", { date: "2026-08-01", time: "09:15" }, { dueAt: "2026-08-01T12:15:00.000Z", allDay: false, priority: 0 }],
    ["in the spring gap, moved forward", { date: "2026-03-08", time: "02:30" }, { dueAt: "2026-03-08T07:30:00.000Z", allDay: false, priority: 0 }],
  ])("create sends the due: %s", async (_what, due, expected) => {
    await t.signedIn();
    await t.ctx.db.update(account).set({ timezone: _what.includes("spring") ? "America/New_York" : "America/Sao_Paulo" });
    const res = await call({ method: "POST", url: "/api/v1/apple/reminders", payload: { clientRef: CLIENT_REF, listId: "list-home", title: "  New synthetic  ", notes: "", ...(due ? { due } : {}) } });
    expect(res.statusCode, res.body).toBe(201);
    expect(stub.calls.at(-1)!.body).toEqual({ listId: "list-home", title: "New synthetic", clientRef: CLIENT_REF, ...expected });
  });

  it.each([
    ["none", 0],
    ["low", 9],
    ["medium", 5],
    ["high", 1],
  ])("priority %s is written as %i", async (priority, value) => {
    await t.signedIn();
    await call({ method: "POST", url: "/api/v1/apple/reminders", payload: { clientRef: CLIENT_REF, listId: "list-home", title: "x", priority } });
    expect((stub.calls.at(-1)!.body as { priority: number }).priority).toBe(value);
  });

  it("the same clientRef twice creates one reminder; after it is deleted the ref is gone", async () => {
    await t.signedIn();
    const before = stub.state.reminders.size;
    const payload = { clientRef: CLIENT_REF, listId: "list-home", title: "Once" };
    const a = await call({ method: "POST", url: "/api/v1/apple/reminders", payload });
    const b = await call({ method: "POST", url: "/api/v1/apple/reminders", payload });
    expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
    expect(a.json()).toEqual(b.json());
    expect(stub.state.reminders.size).toBe(before + 1);
    stub.state.reminders.delete(Buffer.from(a.json().id, "base64url").toString());
    const gone = await call({ method: "POST", url: "/api/v1/apple/reminders", payload });
    expect(gone.statusCode).toBe(409);
    expect(gone.json().error.code).toBe("APPLE_REMINDER_GONE");
  });

  it("a smart list cannot receive a reminder", async () => {
    await t.signedIn();
    const res = await call({ method: "POST", url: "/api/v1/apple/reminders", payload: { clientRef: CLIENT_REF, listId: "smart-urgent", title: "x" } });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toMatchObject({ code: "APPLE_NOT_FOUND", details: { what: "list" } });
  });

  it("no answer in time is 504; saving again with the same clientRef creates nothing more", async () => {
    await t.signedIn();
    BRIDGE_LIMITS.reminderWriteMs = 100;
    stub.state.writeThenHang = /^POST \/reminders$/;
    const payload = { clientRef: CLIENT_REF, listId: "list-home", title: "Maybe" };
    const lost = await call({ method: "POST", url: "/api/v1/apple/reminders", payload });
    expect(lost.statusCode).toBe(504);
    expect(lost.json().error.code).toBe("APPLE_UNCONFIRMED");
    const size = stub.state.reminders.size;
    stub.state.writeThenHang = null;
    expect((await call({ method: "POST", url: "/api/v1/apple/reminders", payload })).statusCode).toBe(201);
    expect(stub.state.reminders.size).toBe(size);
  });

  it("an edit sends only the fields present with baseEtag; a stale etag is a conflict with nothing written", async () => {
    await t.signedIn();
    const { etag } = await get(`reminders/${R1}`);
    const ok = await call({ method: "PATCH", url: `/api/v1/apple/reminders/${R1}`, payload: { baseEtag: etag, title: "Renamed", notes: "", due: null } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(stub.calls.at(-1)!.body).toEqual({ baseEtag: etag, title: "Renamed", notes: null, dueAt: null });
    expect(ok.json()).toEqual({ etag: expect.any(String), advanced: false });
    const version = stub.state.reminders.get("Reminder/0001")!.version;
    const patches = bridgeCalls("PATCH").length;
    const stale = await call({ method: "PATCH", url: `/api/v1/apple/reminders/${R1}`, payload: { baseEtag: etag, title: "Again" } });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe("APPLE_REMINDER_CHANGED");
    expect(stub.state.reminders.get("Reminder/0001")).toMatchObject({ version, title: "Renamed" });
    expect(bridgeCalls("PATCH").length).toBe(patches + 1);
  });

  it("completing a repeating reminder advances it and it stays open; reopening works", async () => {
    await t.signedIn();
    const { etag } = await get(`reminders/${R3}`);
    const done = await call({ method: "PATCH", url: `/api/v1/apple/reminders/${R3}`, payload: { baseEtag: etag, completed: true } });
    expect(done.json()).toMatchObject({ advanced: true });
    expect(await get(`reminders/${R3}`)).toMatchObject({ completed: false, dueDate: "2026-07-15" });
    const plain = await get(`reminders/${R1}`);
    await call({ method: "PATCH", url: `/api/v1/apple/reminders/${R1}`, payload: { baseEtag: plain.etag, completed: true } });
    const closed = await get(`reminders/${R1}`);
    expect(closed.completed).toBe(true);
    const reopened = await call({ method: "PATCH", url: `/api/v1/apple/reminders/${R1}`, payload: { baseEtag: closed.etag, completed: false } });
    expect(reopened.json().advanced).toBe(false);
    expect((await get(`reminders/${R1}`)).completed).toBe(false);
  });

  it("an edit with no answer in time is 504", async () => {
    await t.signedIn();
    BRIDGE_LIMITS.reminderWriteMs = 100;
    stub.state.writeThenHang = /^PATCH /;
    const { etag } = await get(`reminders/${R1}`);
    expect((await call({ method: "PATCH", url: `/api/v1/apple/reminders/${R1}`, payload: { baseEtag: etag, completed: true } })).json().error.code).toBe("APPLE_UNCONFIRMED");
  });

  it("delete checks the etag first, then asks the bridge's delete once (subtasks go with it)", async () => {
    await t.signedIn();
    const parent = toReminderId("Reminder/0004");
    const { etag } = await get(`reminders/${parent}`);
    const res = await call({ method: "DELETE", url: `/api/v1/apple/reminders/${parent}?etag=${encodeURIComponent(etag)}` });
    expect(res.statusCode).toBe(204);
    expect(bridgeCalls("DELETE")).toEqual(["/reminders/Reminder/0004"]);
    expect(stub.calls.at(-1)!.url).toContain("/reminders/Reminder%2F0004");
    expect(stub.state.reminders.has("Reminder/0005")).toBe(false);
    const again = await call({ method: "DELETE", url: `/api/v1/apple/reminders/${parent}?etag=${encodeURIComponent(etag)}` });
    expect(again.statusCode).toBe(404);
    expect(bridgeCalls("DELETE")).toHaveLength(1);
  });

  it("a stale etag deletes nothing; a subtask is never reported as deleted; the bridge's own 404 is 404", async () => {
    await t.signedIn();
    const stale = await call({ method: "DELETE", url: `/api/v1/apple/reminders/${R1}?etag=v1-old` });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe("APPLE_REMINDER_CHANGED");
    const sub = await call({ method: "DELETE", url: `/api/v1/apple/reminders/${SUB}?etag=anything` });
    expect(sub.statusCode).toBe(404);
    expect(bridgeCalls("DELETE")).toEqual([]);
    const { etag } = await get(`reminders/${R2}`);
    stub.state.failWith = { match: /^DELETE /, status: 404, error: "not_found" };
    const gone = await call({ method: "DELETE", url: `/api/v1/apple/reminders/${R2}?etag=${encodeURIComponent(etag)}` });
    expect(gone.json().error).toMatchObject({ code: "APPLE_NOT_FOUND", details: { what: "reminder" } });
    expect((await call({ method: "DELETE", url: `/api/v1/apple/reminders/${R2}` })).statusCode).toBe(400);
  });
});

const RUNS_NOTE = "Title\nHeading\nCode one\nCode two\nBuy\nMilk\nFirst\nSecond\nDone\nQuoted\nbold link bad ￼ <script>x</script>";
const run = (length: number, more: Record<string, unknown> = {}) => ({ length, style: null, indent: 0, checked: null, start: null, quote: false, bold: false, italic: false, underline: false, strike: false, link: null, attachment: null, emphasis: null, ...more });

describe("notes", () => {
  it("folders and the list through the allow-list; the search goes to the bridge, never to a log", async () => {
    await t.signedIn();
    stub.state.folders.push({ id: "../x", name: "bad", parentId: null, isTrash: false });
    const folders = await get("notes/folders");
    expect(folders.items.map((f: { id: string }) => f.id)).toEqual(["DefaultFolder-CloudKit", "F-RECIPES", "F-SOUPS", TRASH_FOLDER]);
    expect(folders.items[2]).toEqual({ id: "F-SOUPS", name: "Soups", parentId: "F-RECIPES", count: 0, isTrash: false });
    const list = await get("notes?q=Synthetic%20shopping");
    expect(list.items.map((n: { id: string }) => n.id)).toEqual(["N-PLAIN"]);
    expect(stub.calls.at(-1)!.query).toEqual({ q: "Synthetic shopping", limit: "50" });
    expect(Object.keys(list.items[0]).sort()).toEqual(["folderId", "hasAttachments", "id", "locked", "modifiedAt", "pinned", "snippet", "title"]);
    expect((await get("notes?folder=F-RECIPES")).items.map((n: { id: string }) => n.id)).toEqual(["N-SHARED"]);
  });

  it("reads a note: HTML built from text and runs, escaped and sanitised; trash and lock known", async () => {
    await t.signedIn();
    const lines = RUNS_NOTE.split("\n");
    const lens = lines.map((l, i) => l.length + (i < lines.length - 1 ? 1 : 0));
    const last = lines.at(-1)!;
    const runs = [
      run(lens[0]!, { style: 0 }),
      run(lens[1]!, { style: 1 }),
      run(lens[2]!, { style: 4 }),
      run(lens[3]!, { style: 4 }),
      run(lens[4]!, { style: 100 }),
      run(lens[5]!, { style: 101, indent: 1 }),
      run(lens[6]!, { style: 102, start: 3 }),
      run(lens[7]!, { style: 102 }),
      run(lens[8]!, { style: 103, checked: true }),
      run(lens[9]!, { quote: true }),
      run(4, { bold: true }),
      run(1),
      run(4, { link: "https://example.com/a?b=1&c=2" }),
      run(1),
      run(3, { link: "javascript:alert(1)" }),
      run(last.length - 13),
    ];
    stub.state.notes.set("N-RICH", note("N-RICH", "F-RECIPES", "Title", RUNS_NOTE, runs, { extra: { html: "<img src=x onerror=alert(1)>" } }));
    const n = await get("notes/N-RICH");
    expect(n).toMatchObject({ id: "N-RICH", inTrash: false, locked: false, attachmentCount: 1, truncated: false });
    expect(n.html).toContain("<h1>Title</h1>");
    expect(n.html).toContain("<h2>Heading</h2>");
    expect(n.html).toContain("<pre>Code one\nCode two</pre>");
    expect(n.html).toContain("<div>• Buy</div>");
    expect(n.html).toContain('<div style="margin:0 0 0 24px">– Milk</div>');
    expect(n.html).toContain("<div>3. First</div><div>4. Second</div>");
    expect(n.html).toContain("<div>☑ Done</div>");
    expect(n.html).toContain("<blockquote><div>Quoted</div></blockquote>");
    expect(n.html).toContain("<strong>bold</strong>");
    expect(n.html).toContain('<a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer nofollow">link</a>');
    expect(n.html).not.toContain("javascript");
    expect(n.html).toContain("📎 &lt;script&gt;x&lt;/script&gt;");
    expect(n.html).not.toContain("<img");
    expect(Object.keys(n).sort()).toEqual(["attachmentCount", "createdAt", "folderId", "hasAttachments", "html", "id", "inTrash", "locked", "modifiedAt", "pinned", "snippet", "title", "truncated"]);

    expect(await get("notes/N-LOCKED")).toMatchObject({ locked: true, html: null, attachmentCount: 0 });
    expect(await get("notes/N-TRASHED")).toMatchObject({ inTrash: true, html: "<div>Synthetic old idea</div>" });
    expect((await call({ method: "GET", url: "/api/v1/apple/notes/N-NONE" })).json().error).toMatchObject({ code: "APPLE_NOT_FOUND", details: { what: "note" } });
  });

  it("creates a plain-text note; the same id twice makes one note; line breaks normalised and placeholders removed", async () => {
    await t.signedIn();
    const payload = { id: NOTE_ID, folder: "F-RECIPES", text: "Synthetic soup\r\nCarrots\rLeeks￼" };
    const a = await call({ method: "POST", url: "/api/v1/apple/notes", payload });
    expect(a.statusCode, a.body).toBe(201);
    expect(stub.calls.at(-1)!.body).toEqual({ id: NOTE_ID, folder: "F-RECIPES", body: "Synthetic soup\nCarrots\nLeeks" });
    expect(a.json()).toMatchObject({ id: NOTE_ID, folderId: "F-RECIPES", inTrash: false, html: "<div>Synthetic soup</div><div>Carrots</div><div>Leeks</div>" });
    const size = stub.state.notes.size;
    expect((await call({ method: "POST", url: "/api/v1/apple/notes", payload })).statusCode).toBe(201);
    expect(stub.state.notes.size).toBe(size);
    const blank = await call({ method: "POST", url: "/api/v1/apple/notes", payload: { id: NOTE_ID, text: "￼ \r\n" } });
    expect(blank.statusCode).toBe(400);
    expect(blank.json().error.details.issues[0].path).toBe("text");
    const intoTrash = await call({ method: "POST", url: "/api/v1/apple/notes", payload: { ...payload, id: NOTE_ID.replace("0A", "1A"), folder: TRASH_FOLDER } });
    expect(intoTrash.json().error).toMatchObject({ code: "APPLE_NOT_FOUND", details: { what: "folder" } });
  });

  it("a create with no answer in time rereads: there → 201, absent → 504", async () => {
    await t.signedIn();
    BRIDGE_LIMITS.noteWriteMs = 100;
    stub.state.writeThenHang = /^POST \/notes$/;
    const made = await call({ method: "POST", url: "/api/v1/apple/notes", payload: { id: NOTE_ID, text: "Synthetic made" } });
    expect(made.statusCode).toBe(201);
    expect(made.json().id).toBe(NOTE_ID);
    stub.state.hang = /^POST \/notes$/;
    const lost = await call({ method: "POST", url: "/api/v1/apple/notes", payload: { id: NOTE_ID.replace("0A", "2A"), text: "Synthetic lost" } });
    expect(lost.statusCode).toBe(504);
    expect(lost.json().error.code).toBe("APPLE_UNCONFIRMED");
  });

  it("move, trash and restore ask the right bridge route after reading the note", async () => {
    await t.signedIn();
    expect((await call({ method: "POST", url: "/api/v1/apple/notes/N-PLAIN/move", payload: { folder: "F-SOUPS" } })).json()).toEqual({ folderId: "F-SOUPS" });
    expect((await call({ method: "POST", url: "/api/v1/apple/notes/N-PLAIN/trash" })).json()).toEqual({ folderId: TRASH_FOLDER });
    expect((await call({ method: "POST", url: "/api/v1/apple/notes/N-PLAIN/restore", payload: {} })).json()).toEqual({ folderId: "DefaultFolder-CloudKit" });
    expect((await call({ method: "POST", url: "/api/v1/apple/notes/N-TRASHED/restore", payload: { folder: "F-RECIPES" } })).json()).toEqual({ folderId: "F-RECIPES" });
    expect(stub.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "GET /notes/N-PLAIN",
      "POST /notes/N-PLAIN/move",
      "GET /notes/N-PLAIN",
      "POST /notes/N-PLAIN/trash",
      "GET /notes/N-PLAIN",
      "POST /notes/N-PLAIN/restore",
      "GET /notes/N-TRASHED",
      "POST /notes/N-TRASHED/restore",
    ]);
    expect(stub.calls.filter((c) => c.method === "POST").map((c) => c.body)).toEqual([{ folder: "F-SOUPS" }, undefined, {}, { folder: "F-RECIPES" }]);
  });

  it("read-only notes: locked refused before any write; shared, in trash, not in trash and Recently Deleted as target", async () => {
    await t.signedIn();
    for (const how of ["move", "trash", "restore"]) {
      const res = await call({ method: "POST", url: `/api/v1/apple/notes/N-LOCKED/${how}`, payload: how === "move" ? { folder: "F-RECIPES" } : {} });
      expect(res.statusCode, how).toBe(409);
      expect(res.json().error).toMatchObject({ code: "APPLE_NOTE_READ_ONLY", details: { reason: "locked" } });
    }
    expect(bridgeCalls("POST")).toEqual([]);
    const shared = await call({ method: "POST", url: "/api/v1/apple/notes/N-SHARED/trash" });
    expect(shared.json().error).toMatchObject({ code: "APPLE_NOTE_READ_ONLY", details: { reason: "shared" } });
    expect(stub.state.notes.get("N-SHARED")!.folderId).toBe("F-RECIPES");
    const trashed = await call({ method: "POST", url: "/api/v1/apple/notes/N-TRASHED/move", payload: { folder: "F-RECIPES" } });
    expect(trashed.json().error).toMatchObject({ code: "APPLE_NOTE_READ_ONLY", details: { reason: "in_trash" } });
    const notTrashed = await call({ method: "POST", url: "/api/v1/apple/notes/N-PLAIN/restore", payload: { folder: "F-RECIPES" } });
    expect(notTrashed.json().error.code).toBe("APPLE_NOTE_NOT_IN_TRASH");
    const toTrash = await call({ method: "POST", url: "/api/v1/apple/notes/N-PLAIN/move", payload: { folder: TRASH_FOLDER } });
    expect(toTrash.statusCode).toBe(404);
    expect(toTrash.json().error.details).toEqual({ what: "folder" });
  });

  it("a filing with no answer in time rereads: the note in place → success, otherwise 504", async () => {
    await t.signedIn();
    BRIDGE_LIMITS.noteWriteMs = 100;
    stub.state.writeThenHang = /^POST \/notes\/[^/]+\/(move|trash)$/;
    expect((await call({ method: "POST", url: "/api/v1/apple/notes/N-PLAIN/move", payload: { folder: "F-SOUPS" } })).json()).toEqual({ folderId: "F-SOUPS" });
    expect((await call({ method: "POST", url: "/api/v1/apple/notes/N-PLAIN/trash" })).json()).toEqual({ folderId: TRASH_FOLDER });
    stub.state.writeThenHang = null;
    stub.state.hang = /^POST \/notes\/[^/]+\/restore$/;
    const lost = await call({ method: "POST", url: "/api/v1/apple/notes/N-PLAIN/restore", payload: {} });
    expect(lost.statusCode).toBe(504);
    expect(lost.json().error.code).toBe("APPLE_UNCONFIRMED");
  });

  it("Apple refusing, the bridge's own 'unconfirmed' and a busy bridge", async () => {
    await t.signedIn();
    for (const [error, status, code] of [
      ["note_refused", 409, "APPLE_REFUSED"],
      ["note_unconfirmed", 504, "APPLE_UNCONFIRMED"],
      ["notes_busy", 503, "APPLE_UNAVAILABLE"],
    ] as const) {
      stub.state.failWith = { match: /^POST \/notes\/N-PLAIN\/move$/, status, error };
      const res = await call({ method: "POST", url: "/api/v1/apple/notes/N-PLAIN/move", payload: { folder: "F-SOUPS" } });
      expect(res.json().error.code).toBe(code);
    }
    expect(stub.state.notes.get("N-PLAIN")!.folderId).toBe("DefaultFolder-CloudKit");
  });
});

describe("answers are checked against what was asked (v0.6 review)", () => {
  const otherNote = () => ({ id: "N-PLAIN", title: "t", snippet: "", folderId: "DefaultFolder-CloudKit", locked: false, body: "x" });

  it("a note detail with another id is outside the contract, and no filing write follows a mismatched preflight", async () => {
    await t.signedIn();
    stub.state.answerWith = { match: /^GET \/notes\/N-LOCKED$/, body: otherNote() };
    const read = await call({ method: "GET", url: "/api/v1/apple/notes/N-LOCKED" });
    expect(read.json().error).toMatchObject({ code: "APPLE_BRIDGE_ERROR", details: { reason: "contract" } });
    for (const how of ["trash", "move", "restore"]) {
      const res = await call({ method: "POST", url: `/api/v1/apple/notes/N-LOCKED/${how}`, payload: { folder: "F-RECIPES" } });
      expect(res.statusCode, how).toBe(502);
    }
    expect(stub.calls.filter((c) => c.method === "POST")).toEqual([]);
  });

  it("a created note answered under another id is outside the contract", async () => {
    await t.signedIn();
    stub.state.answerWith = { match: /^POST \/notes$/, body: otherNote() };
    const res = await call({ method: "POST", url: "/api/v1/apple/notes", payload: { id: NOTE_ID, text: "x" } });
    expect(res.statusCode).toBe(502);
    expect(res.json().error.details.reason).toBe("contract");
  });

  it("a reminder detail with another id is outside the contract", async () => {
    await t.signedIn();
    stub.state.answerWith = { match: /^GET \/reminders\/Reminder\/0001$/, body: { id: "Reminder/0002", title: "t" } };
    const res = await call({ method: "GET", url: `/api/v1/apple/reminders/${R1}` });
    expect(res.statusCode).toBe(502);
  });

  it("a note text over the limit is cut and marked truncated, built as plain text", async () => {
    await t.signedIn();
    BRIDGE_LIMITS.noteTextMaxUnits = 8;
    const body = "abcdefghij\nklm";
    stub.state.answerWith = { match: /^GET \/notes\/N-PLAIN$/, body: { ...otherNote(), body, runs: [{ length: body.length, bold: true }] } };
    const n = await get("notes/N-PLAIN");
    expect(n.truncated).toBe(true);
    expect(n.html).toContain("abcdefgh");
    expect(n.html).not.toContain("ij");
    expect(n.html).not.toContain("<strong>");
  });

  it("a collection over the limit is refused before it is walked", async () => {
    await t.signedIn();
    stub.state.answerWith = { match: /^GET \/reminders\/lists$/, body: Array.from({ length: 501 }, () => null) };
    const res = await call({ method: "GET", url: "/api/v1/apple/reminders/lists" });
    expect(res.statusCode).toBe(502);
    expect(res.json().error.details.reason).toBe("contract");
  });

  it("each endpoint has its own byte cap: a status answer over the small cap is unreachable", async () => {
    await t.signedIn();
    stub.state.answerWith = { match: /^GET \/status$/, body: { state: "alive", pad: "x".repeat(BRIDGE_LIMITS.smallMaxBytes) } };
    expect((await get("status")).state).toBe("unreachable");
  });
});

describe("etags: the detail reads the etag first; a list etag never authorises a text edit", () => {
  it("the detail asks the batch before the content", async () => {
    await t.signedIn();
    await get(`reminders/${R1}`);
    expect(bridgeCalls("GET")).toEqual(["/reminders/batch", "/reminders/Reminder/0001"]);
  });

  it("a listed etag completes, reopens and deletes, but an edit of text is refused before the bridge is asked", async () => {
    await t.signedIn();
    const listed = (await get("reminders?view=all")).items.find((r: { id: string }) => r.id === R1).etag as string;
    const real = (await get(`reminders/${R1}`)).etag as string;
    expect(listed).toBe(`~${real}`);
    stub.calls.length = 0;
    const edit = await call({ method: "PATCH", url: `/api/v1/apple/reminders/${R1}`, payload: { baseEtag: listed, title: "Overwrite" } });
    expect(edit.statusCode).toBe(400);
    expect(edit.json().error.code).toBe("VALIDATION_ERROR");
    expect(stub.calls).toEqual([]);
    const done = await call({ method: "PATCH", url: `/api/v1/apple/reminders/${R1}`, payload: { baseEtag: listed, completed: true } });
    expect(done.statusCode, done.body).toBe(200);
    expect(stub.calls.at(-1)!.body).toEqual({ baseEtag: real, completed: true });
    const next = (await get(`reminders/${R2}`)).etag as string;
    const del = await call({ method: "DELETE", url: `/api/v1/apple/reminders/${R2}?etag=${encodeURIComponent(`~${next}`)}` });
    expect(del.statusCode, del.body).toBe(204);
  });
});
