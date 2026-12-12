// An in-memory iCloud bridge behind a stub `fetch`, for the route tests (no network). It speaks the bridge's HTTP API
// as Philotes uses it: the token, the owner header, the session states, a sign-in with one fixed code, reminder lists,
// reminders with subtasks and etags, note folders, notes with formatting runs, the not-synced state and the error
// codes. Every value is synthetic. Switches make it hang, trickle, overflow, redirect, answer non-JSON or fail.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { logSerializers as appLogSerializers } from "../app.js";
import { BRIDGE_LIMITS } from "../bridge/client.js";
import { type Inject, OWNER, useTestApp } from "./helpers.js";

export const STUB_BRIDGE_URL = "http://icloud-bridge:8080";
export const STUB_BRIDGE_TOKEN = "stub-bridge-token-0123456789abcdef-synthetic";
export const STUB_APPLE_ID = "owner.synthetic@example.test";
export const STUB_APPLE_PASSWORD = "Synthetic-Apple-Password-7Q";
export const STUB_ACCOUNT_NAME = "Synthetic Owner Name";
export const STUB_CODE = "123456";
export const TRASH_FOLDER = "TrashFolder-CloudKit";
export const DEFAULT_FOLDER = "DefaultFolder-CloudKit";

export type SessionState = "signed_out" | "awaiting_code" | "alive" | "away" | "needs_code" | "needs_sign_in";

export type StubReminder = {
  id: string;
  listId: string;
  parentId: string | null;
  title: string;
  notes: string | null;
  due: string | null;
  allDay: boolean;
  flagged: boolean;
  priority: number;
  completedAt: string | null;
  recurring: boolean;
  version: number;
  extra?: Record<string, unknown>;
};

export type StubNote = {
  id: string;
  folderId: string;
  title: string;
  snippet: string;
  body: string | null;
  runs: unknown;
  locked: boolean;
  pinned: boolean;
  shared: boolean;
  modifiedAt: string;
  createdAt: string;
  extra?: Record<string, unknown>;
};

export type StubCall = { method: string; path: string; query: Record<string, string>; headers: Record<string, string>; body: unknown; url: string; redirect: RequestInit["redirect"] };

/** A switch applies to the requests whose `METHOD /decoded/path` it matches. */
type Match = RegExp | null;

export type BridgeStubState = {
  token: string;
  /** The owner header value the bridge has recorded; null before any sign-in. */
  owner: string | null;
  /** A stored session without an owner (made by the bridge's command line). */
  ownerUnknown: boolean;
  session: SessionState;
  appleId: string;
  password: string;
  /** Sign-in answers alive at once (a trusted session, no code needed). */
  trusted: boolean;
  trustedDevices: number;
  phones: Array<Record<string, unknown>>;
  smsTo: number | null;
  resends: number;
  accountName: string;
  offered: { reminders: boolean; notes: boolean };
  advancedProtectionWaiting: string[];
  synced: { reminders: boolean; notes: boolean };
  running: { reminders: boolean; notes: boolean };
  lastError: { reminders: unknown; notes: unknown };
  outbox: { pending: number; refusedCount: number } | null;
  syncAsks: string[];
  lists: Array<Record<string, unknown>>;
  reminders: Map<string, StubReminder>;
  clientRefs: Map<string, string>;
  folders: Array<{ id: string; name: string; parentId: string | null; isTrash: boolean; extra?: Record<string, unknown> }>;
  notes: Map<string, StubNote>;
  /** Requests to routes Philotes must never call (permanent deletes, saves, attachments, folders, Drive, Photos). */
  forbidden: string[];
  hang: Match;
  /** Starts a 200 answer and never ends it. */
  trickle: Match;
  /** A 200 answer that never stops growing. */
  oversize: Match;
  redirect: Match;
  nonJson: Match;
  networkError: Match;
  /** A 200 that carries an `error` key. */
  okWithError: Match;
  /** A 404 without the bridge's error body (an older bridge). */
  missingRoute: Match;
  /** Does the work, then never answers (Philotes' deadline passes first). */
  writeThenHang: Match;
  /** Answers this error instead of doing anything. */
  failWith: { match: RegExp; status: number; error: string } | null;
  /** Answers 200 with this body instead of doing anything. */
  answerWith: { match: RegExp; body: unknown } | null;
};

const ago = (minutes: number) => new Date(Date.parse("2026-07-10T12:00:00Z") - minutes * 60_000).toISOString();

export function bridgeStubState(): BridgeStubState {
  const reminder = (r: Partial<StubReminder> & { id: string; title: string }): StubReminder => ({
    listId: "list-home",
    parentId: null,
    notes: null,
    due: null,
    allDay: false,
    flagged: false,
    priority: 0,
    completedAt: null,
    recurring: false,
    version: 1,
    ...r,
  });
  const reminders = [
    reminder({ id: "Reminder/0001", title: "Buy synthetic bread", due: "2026-07-15T00:00:00Z", allDay: true, priority: 1, notes: "Whole grain" }),
    reminder({ id: "Reminder/0002", title: "Call the synthetic plumber", due: "2026-07-15T13:30:00Z", flagged: true, priority: 5 }),
    reminder({ id: "Reminder/0003", title: "Water synthetic plants", recurring: true, due: "2026-07-14T09:00:00Z" }),
    reminder({ id: "Reminder/0004", title: "Pack synthetic bag", listId: "list-trip" }),
    reminder({ id: "Reminder/0005", title: "Synthetic socks", listId: "list-trip", parentId: "Reminder/0004" }),
    reminder({ id: "Reminder/0006", title: "Old synthetic task", completedAt: "2026-07-01T10:00:00Z", priority: 9 }),
  ];
  return {
    token: STUB_BRIDGE_TOKEN,
    owner: null,
    ownerUnknown: false,
    session: "signed_out",
    appleId: STUB_APPLE_ID,
    password: STUB_APPLE_PASSWORD,
    trusted: false,
    trustedDevices: 2,
    phones: [{ id: 3, masked: "•• •••• ••42" }],
    smsTo: null,
    resends: 0,
    accountName: STUB_ACCOUNT_NAME,
    offered: { reminders: true, notes: true },
    advancedProtectionWaiting: [],
    synced: { reminders: true, notes: true },
    running: { reminders: false, notes: false },
    lastError: { reminders: null, notes: null },
    outbox: { pending: 0, refusedCount: 0 },
    syncAsks: [],
    lists: [
      { id: "list-home", name: "Home", color: "#FF2968FF", count: 4, smart: false, isDefault: true, sections: [{ id: "s1", name: "Kitchen" }] },
      { id: "list-trip", name: "Trip", color: "not-a-colour", count: 2, smart: false, isDefault: false, sections: [] },
      { id: "smart-urgent", name: "Urgent", color: null, count: 1, smart: true, isDefault: false, sections: [] },
    ],
    reminders: new Map(reminders.map((r) => [r.id, r])),
    clientRefs: new Map(),
    folders: [
      { id: DEFAULT_FOLDER, name: "Notes", parentId: null, isTrash: false },
      { id: "F-RECIPES", name: "Recipes", parentId: null, isTrash: false },
      { id: "F-SOUPS", name: "Soups", parentId: "F-RECIPES", isTrash: false },
      { id: TRASH_FOLDER, name: "Recently Deleted", parentId: null, isTrash: true },
    ],
    notes: new Map(
      [
        note("N-PLAIN", DEFAULT_FOLDER, "Synthetic shopping list", "Synthetic shopping list\nMilk\nEggs", null),
        note("N-LOCKED", DEFAULT_FOLDER, "Synthetic secret", null, null, { locked: true }),
        note("N-SHARED", "F-RECIPES", "Synthetic shared soup", "Synthetic shared soup", null, { shared: true }),
        note("N-TRASHED", TRASH_FOLDER, "Synthetic old idea", "Synthetic old idea", null),
      ].map((n) => [n.id, n]),
    ),
    forbidden: [],
    hang: null,
    trickle: null,
    oversize: null,
    redirect: null,
    nonJson: null,
    networkError: null,
    okWithError: null,
    missingRoute: null,
    writeThenHang: null,
    failWith: null,
    answerWith: null,
  };
}

export function note(id: string, folderId: string, title: string, body: string | null, runs: unknown, more: Partial<StubNote> = {}): StubNote {
  return { id, folderId, title, snippet: body?.split("\n")[1] ?? "", body, runs, locked: false, pinned: false, shared: false, modifiedAt: ago(5), createdAt: ago(600), ...more };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
// `detail` may carry Apple's own words on the real bridge: the stub puts a recognisable text there.
const error = (status: number, code: string, detail = "") => json({ error: code, detail: detail || `stub detail for ${code}` }, status);
export const STUB_DETAIL_MARK = "stub detail for";

const FORBIDDEN = [/^POST \/notes\/[^/]+\/(save|attach)$/, /^POST \/notes\/folders$/, /^POST \/notes\/folders\/[^/]+\/rename$/, /^\w+ \/(drive|photos)(\/|$)/];

const etagOf = (r: StubReminder) => `v1-${r.id.length}-${r.version}`;

/** Never resolves; rejects when the caller's signal aborts, like a real fetch. */
function hung(signal: AbortSignal | null | undefined): Promise<Response> {
  return new Promise((_resolve, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

export function createBridgeStub(): { fetch: typeof fetch; state: BridgeStubState; calls: StubCall[]; reset(): void } {
  const state = bridgeStubState();
  const calls: StubCall[] = [];

  const reminderItem = (r: StubReminder) => ({
    id: r.id,
    title: r.title,
    notes: r.notes,
    due: r.due,
    allDay: r.allDay,
    flagged: r.flagged,
    priority: r.priority,
    completed: r.completedAt !== null,
    completedAt: r.completedAt,
    listId: r.listId,
    sectionId: null,
    parentId: r.parentId,
    hasSubtasks: [...state.reminders.values()].some((s) => s.parentId === r.id),
    ...r.extra,
  });
  const noteItem = (n: StubNote) => ({
    id: n.id,
    title: n.title,
    snippet: n.snippet,
    folderId: n.folderId,
    pinned: n.pinned,
    locked: n.locked,
    modifiedAt: n.modifiedAt,
    hasAttachments: n.body?.includes("￼") ?? false,
    ...n.extra,
  });
  const noteDetail = (n: StubNote) => ({ ...noteItem(n), createdAt: n.createdAt, body: n.locked ? null : n.body, runs: n.locked ? null : n.runs, editable: false, editableReason: "stub" });
  const page = <T>(items: T[], query: Record<string, string>) => {
    const from = query.cursor ? Number(/^v1:(\d+)$/.exec(query.cursor)?.[1] ?? NaN) : 0;
    if (!Number.isInteger(from)) return null;
    const limit = Number(query.limit ?? 50);
    const slice = items.slice(from, from + limit);
    return { items: slice, nextCursor: from + slice.length < items.length ? `v1:${from + slice.length}` : null };
  };

  function handle(method: string, segments: string[], query: Record<string, string>, headers: Record<string, string>, body: unknown): Response {
    const company = headers["x-company-id"] ?? "";
    if (headers.authorization !== `Bearer ${state.token}`) return error(401, "bad_token");
    if (!/^\d{1,18}$/.test(company.trim())) return error(400, "missing_company");
    if (state.ownerUnknown) return error(403, "owner_unknown");
    if (state.owner !== null && state.owner !== company) return error(403, "not_owner");
    const b = (body ?? {}) as Record<string, unknown>;
    const route = `${method} ${segments.map((s, i) => (i > 0 && !["folders", "lists", "batch", "login", "status", "move", "trash", "restore", "resend", "sms", "code"].includes(s) ? ":id" : s)).join("/")}`;

    switch (route) {
      case "GET status":
        return json({
          state: state.session,
          owner: state.owner,
          accountName: state.accountName,
          awaitingCode: state.session === "awaiting_code",
          advancedProtectionWaiting: state.advancedProtectionWaiting,
          lastCheckAt: null,
          services: { ...state.offered, photos: true, drive: true, calendar: true, contacts: true },
          // Unknown fields the allow-list must drop.
          password: state.password,
          token: state.token,
        });
      case "POST login": {
        if (typeof b.appleId !== "string" || typeof b.password !== "string" || !b.appleId.trim() || !b.password) return error(400, "missing_fields");
        if (state.session === "alive" || state.session === "away") return error(409, "already_signed_in");
        if (b.appleId !== state.appleId || b.password !== state.password) return error(401, "bad_credentials", `Apple refused ${String(b.appleId)}`);
        state.owner = company;
        state.smsTo = null;
        if (state.trusted) {
          state.session = "alive";
          return json({ state: "alive" });
        }
        state.session = "awaiting_code";
        return json({ state: "awaiting_code", trustedDevices: state.trustedDevices, tooManyCodes: false, securityKey: false, phones: state.phones, extra: "<script>x</script>" });
      }
      case "POST login/resend":
        if (state.session !== "awaiting_code") return error(409, "no_login");
        state.resends += 1;
        return json({ ok: true });
      case "POST login/sms":
        if (state.session !== "awaiting_code") return error(409, "no_login");
        if (typeof b.phoneId !== "number") return error(400, "bad_body");
        state.smsTo = b.phoneId;
        return json({ ok: true });
      case "POST login/code": {
        if (typeof b.code !== "string" || !/^\d{6}$/.test(b.code)) return error(400, "bad_code_format");
        if (state.session !== "awaiting_code") return error(409, "no_login");
        if (b.code !== STUB_CODE || (state.smsTo !== null && b.phoneId !== state.smsTo)) return error(401, "bad_code");
        state.session = "alive";
        return json({ state: "alive" });
      }
      case "POST logout":
        state.session = "signed_out";
        state.owner = null;
        state.synced = { reminders: false, notes: false };
        return json({ state: "signed_out" });
      case "GET sync/status": {
        const entry = (service: "reminders" | "notes") => ({
          service,
          lastOkAt: state.synced[service] ? ago(3) : null,
          lastErrorAt: null,
          lastError: state.lastError[service],
          running: state.running[service],
          nextAt: ago(-10),
          counts: null,
          ...(service === "reminders" ? { outbox: state.outbox && { ...state.outbox, retrying: 0, refused: [{ id: "x", kind: "edit", reason: "Apple's synthetic refusal words", at: ago(1) }] } } : {}),
        });
        return json({ services: [entry("notes"), entry("reminders"), { service: "photos", lastOkAt: null }] });
      }
      case "POST sync":
        if (state.session !== "alive") return error(409, "not_connected");
        state.syncAsks.push(String(b.service));
        return json({ ok: true, service: b.service }, 202);
    }

    const service = segments[0] === "reminders" ? "reminders" : segments[0] === "notes" ? "notes" : null;
    if (service && !state.synced[service]) return error(409, "not_synced");
    // Reads answer from the bridge's copy whatever the session. A reminder write only changes that copy and is
    // queued for Apple, so it is accepted too; a note write goes to Apple within the request and needs a live session.
    if (service === "notes" && method !== "GET" && state.session !== "alive") return error(409, "not_connected");

    switch (route) {
      case "GET reminders/lists":
        return json(state.lists);
      case "GET reminders": {
        if (query.view && !["all", "today", "scheduled", "flagged", "completed"].includes(query.view)) return error(400, "bad_query");
        let items = [...state.reminders.values()].filter((r) => (query.view === "completed" ? r.completedAt !== null : r.completedAt === null));
        if (query.list) items = items.filter((r) => r.listId === query.list);
        if (query.view === "flagged") items = items.filter((r) => r.flagged);
        if (query.q) items = items.filter((r) => `${r.title}\n${r.notes ?? ""}`.toLowerCase().includes(query.q!.toLowerCase()));
        const out = page(items.map(reminderItem), query);
        return out ? json(out) : error(400, "bad_cursor");
      }
      case "GET reminders/batch": {
        const ids = (query.ids ?? "").split(",").filter(Boolean);
        if (ids.length === 0) return error(400, "bad_query");
        const items = [];
        const missing = [];
        for (const id of ids) {
          const r = state.reminders.get(id);
          if (r && r.parentId === null) items.push({ id, listId: r.listId, title: r.title, notes: r.notes, dueAt: r.due, allDay: r.allDay, priority: r.priority, completed: r.completedAt !== null, completedAt: r.completedAt, recurring: r.recurring, etag: etagOf(r) });
          else missing.push(id);
        }
        return json({ items, missing });
      }
      case "GET reminders/:id": {
        const r = state.reminders.get(segments[1]!);
        if (!r) return error(404, "not_found");
        return json({ ...reminderItem(r), subtasks: [...state.reminders.values()].filter((s) => s.parentId === r.id).map(reminderItem) });
      }
      case "POST reminders": {
        if (typeof b.clientRef !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(b.clientRef)) return error(400, "bad_client_ref");
        if (typeof b.title !== "string" || !b.title.trim()) return error(400, "bad_title");
        const known = state.clientRefs.get(b.clientRef);
        if (known) {
          const r = state.reminders.get(known);
          return r ? json({ id: r.id, etag: etagOf(r) }) : error(410, "gone");
        }
        if (!state.lists.some((l) => l.id === b.listId && l.smart === false)) return error(404, "list_not_found");
        const allDay = b.allDay === true;
        const due = typeof b.dueAt === "string" ? (allDay ? `${b.dueAt}T00:00:00Z` : b.dueAt) : null;
        const r: StubReminder = { id: `Reminder/${randomUUID()}`, listId: String(b.listId), parentId: null, title: b.title.trim(), notes: typeof b.notes === "string" ? b.notes : null, due, allDay, flagged: false, priority: typeof b.priority === "number" ? b.priority : 0, completedAt: null, recurring: false, version: 1 };
        state.reminders.set(r.id, r);
        state.clientRefs.set(b.clientRef, r.id);
        if (state.outbox) state.outbox.pending += 1;
        return json({ id: r.id, etag: etagOf(r) });
      }
      case "PATCH reminders/:id": {
        const r = state.reminders.get(segments[1]!);
        if (!r || r.parentId !== null) return error(404, "not_found");
        if (typeof b.baseEtag === "string" && b.baseEtag !== etagOf(r)) return error(409, "conflict", etagOf(r));
        if (typeof b.title === "string") r.title = b.title.trim();
        if ("notes" in b) r.notes = typeof b.notes === "string" && b.notes.trim() ? b.notes : null;
        if ("dueAt" in b) {
          r.allDay = b.allDay === true;
          r.due = typeof b.dueAt === "string" ? (r.allDay ? `${b.dueAt}T00:00:00Z` : b.dueAt) : null;
        }
        if (typeof b.priority === "number") r.priority = b.priority;
        let advanced = false;
        if (b.completed === true && r.recurring && r.due) {
          r.due = new Date(Date.parse(r.due) + 86_400_000).toISOString();
          advanced = true;
        } else if (typeof b.completed === "boolean") r.completedAt = b.completed ? ago(0) : null;
        r.version += 1;
        return json({ etag: etagOf(r), ...(advanced ? { advanced: true, dueAt: r.due } : {}) });
      }
      case "DELETE reminders/:id": {
        const r = state.reminders.get(segments[1]!);
        if (!r || r.parentId !== null) return error(404, "not_found");
        state.reminders.delete(r.id);
        for (const s of [...state.reminders.values()]) if (s.parentId === r.id) state.reminders.delete(s.id);
        return json({ deleted: true });
      }
      case "GET notes/folders":
        return json(state.folders.map((f) => ({ id: f.id, name: f.name, count: [...state.notes.values()].filter((n) => n.folderId === f.id).length, isTrash: f.isTrash, parentId: f.parentId, ...f.extra })));
      case "GET notes": {
        let items = [...state.notes.values()].filter((n) => (query.folder ? n.folderId === query.folder : n.folderId !== TRASH_FOLDER));
        if (query.q) items = items.filter((n) => n.folderId !== TRASH_FOLDER && `${n.title}\n${n.body ?? ""}`.toLowerCase().includes(query.q!.toLowerCase()));
        items.sort((a, b2) => Number(b2.pinned) - Number(a.pinned) || b2.modifiedAt.localeCompare(a.modifiedAt));
        const out = page(items.map(noteItem), query);
        return out ? json(out) : error(400, "bad_cursor");
      }
      case "GET notes/:id": {
        const n = state.notes.get(segments[1]!);
        return n ? json(noteDetail(n)) : error(404, "not_found");
      }
      case "POST notes": {
        if (typeof b.id !== "string" || !/^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/.test(b.id)) return error(400, "bad_id");
        if (typeof b.body !== "string" || !b.body.trim() || b.body.includes("\r") || b.body.includes("￼")) return error(400, "bad_body");
        const folder = typeof b.folder === "string" && b.folder ? b.folder : DEFAULT_FOLDER;
        if (!state.folders.some((f) => f.id === folder && !f.isTrash)) return error(400, "bad_folder");
        const known = state.notes.get(b.id);
        if (known) return json({ ...noteDetail(known), ok: true });
        const title = b.body.split("\n")[0]!;
        const n = note(b.id, folder, title, b.body, [{ length: b.body.length, style: null, indent: 0, checked: null, start: null, quote: false, bold: false, italic: false, underline: false, strike: false, link: null, attachment: null, emphasis: null }]);
        state.notes.set(n.id, n);
        return json({ ...noteDetail(n), ok: true });
      }
      case "POST notes/:id/move":
      case "POST notes/:id/trash":
      case "POST notes/:id/restore": {
        const how = segments[2]!;
        const n = state.notes.get(segments[1]!);
        if (!n) return error(404, "not_found");
        const to = how === "trash" ? TRASH_FOLDER : typeof b.folder === "string" && b.folder ? b.folder : how === "restore" ? DEFAULT_FOLDER : "";
        if (how === "move" && !to) return error(400, "bad_folder");
        if (how !== "trash" && !state.folders.some((f) => f.id === to && !f.isTrash)) return error(400, "bad_folder");
        if (n.shared) return error(409, "shared");
        const inTrash = n.folderId === TRASH_FOLDER;
        if (how === "move" && inTrash) return error(409, "in_trash");
        if (how === "restore" && !inTrash && n.folderId !== to) return error(409, "not_in_trash");
        n.folderId = to;
        return json({ ok: true, folderId: to });
      }
    }
    return new Response("not found", { status: 404 });
  }

  const stubFetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = (init.method ?? "GET").toUpperCase();
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    // Split first, then decode each segment: reminder ids carry an encoded slash.
    const segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const query = Object.fromEntries(url.searchParams.entries());
    calls.push({ method, path: `/${segments.join("/")}`, query, headers, body, url: url.href, redirect: init.redirect });
    const key = `${method} /${segments.join("/")}`;
    const on = (m: Match) => m !== null && m.test(key);

    if (FORBIDDEN.some((f) => f.test(key))) {
      state.forbidden.push(key);
      return error(500, "internal");
    }
    if (on(state.networkError)) throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
    if (on(state.hang)) return hung(init.signal);
    if (on(state.redirect)) return new Response(null, { status: 302, headers: { location: "http://elsewhere.example/steal" } });
    if (on(state.nonJson)) return new Response("<html>gateway</html>", { status: 200, headers: { "content-type": "text/html" } });
    if (on(state.okWithError)) return json({ error: "internal" });
    if (on(state.missingRoute)) return new Response("", { status: 404 });
    if (state.failWith && state.failWith.match.test(key)) return error(state.failWith.status, state.failWith.error);
    if (state.answerWith && state.answerWith.match.test(key)) return json(state.answerWith.body);
    if (on(state.trickle) || on(state.oversize)) {
      const endless = on(state.oversize);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"items":['));
        },
        pull(controller) {
          // Oversize: an endless body (pulled as fast as it is read). Trickle: nothing more, ever.
          if (endless) controller.enqueue(new TextEncoder().encode(`${'"x",'.repeat(1024)}`));
          else return new Promise(() => undefined);
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "application/json" } });
    }
    const answer = handle(method, segments, query, headers, body);
    if (on(state.writeThenHang)) {
      await answer.body?.cancel();
      return hung(init.signal);
    }
    return answer;
  };

  return {
    fetch: stubFetch as typeof fetch,
    state,
    calls,
    reset() {
      Object.assign(state, bridgeStubState());
      calls.length = 0;
    },
  };
}

// ---- the harness of the apple tests ----

/** What the app's logger writes for a request (its own serializer) or a reply (Fastify's): never a body or a query. */
function logSerializers(key: string, value: unknown): unknown {
  if (key === "req" && isRecord(value)) return appLogSerializers.req(value as never);
  if (key === "res" && isRecord(value)) return { statusCode: value.statusCode };
  return value;
}
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/**
 * A test app whose bridge is the stub, with every answer body and every log line captured, the bridge's limits
 * restored after each test, and the checks every test shares: no forbidden route was asked, every request went to
 * the linked origin with the token and the owner header, and no body or log line carries a secret.
 */
export function useBridgeTest() {
  const stub = createBridgeStub();
  const ctx = useTestApp({ bridgeFetch: stub.fetch });
  const limits = { ...BRIDGE_LIMITS };
  const bodies: string[] = [];
  const logged: string[] = [];
  let inject: Inject;

  beforeEach(async () => {
    stub.reset();
    bodies.length = 0;
    logged.length = 0;
    ({ inject } = await ctx.signUpOwner());
    for (const level of ["fatal", "error", "warn", "info", "debug", "trace"] as const) {
      vi.spyOn(ctx.app.log, level).mockImplementation(((...args: unknown[]) => {
        logged.push(JSON.stringify(args, logSerializers));
      }) as never);
    }
  });

  afterEach(() => {
    Object.assign(BRIDGE_LIMITS, limits);
    expect(stub.state.forbidden).toEqual([]);
    for (const call of stub.calls) {
      expect(new URL(call.url).origin).toBe(STUB_BRIDGE_URL);
      expect(call.headers["x-company-id"]).toBe("999999");
      // Real fetch follows redirects by default and would forward the body (the Apple password) to wherever it points.
      expect(call.redirect).toBe("manual");
    }
    const secrets = [STUB_BRIDGE_TOKEN, STUB_APPLE_PASSWORD, STUB_DETAIL_MARK, OWNER.password];
    for (const body of bodies) for (const secret of [...secrets, STUB_APPLE_ID]) expect(body).not.toContain(secret);
    for (const line of logged) {
      for (const secret of [...secrets, STUB_APPLE_ID, STUB_ACCOUNT_NAME, "synthetic", "Synthetic", "icloud-bridge"]) expect(line).not.toContain(secret);
    }
    vi.restoreAllMocks();
  });

  const call: Inject = async (options) => {
    const res = await inject(options);
    bodies.push(res.body);
    return res;
  };

  return {
    ctx,
    stub,
    call,
    logged,
    /** Links the stub through the route, as the screen does. */
    async link() {
      const res = await call({ method: "PUT", url: "/api/v1/apple/bridge", payload: { url: STUB_BRIDGE_URL, token: STUB_BRIDGE_TOKEN, currentPassword: OWNER.password } });
      expect(res.statusCode, res.body).toBe(200);
    },
    /** Linked, with a live Apple session that Philotes owns. */
    async signedIn() {
      await this.link();
      stub.state.session = "alive";
      stub.state.owner = "999999";
    },
  };
}
