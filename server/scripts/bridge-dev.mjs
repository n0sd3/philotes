// A fake iCloud bridge for looking at the Apple Reminders and Notes screens: plain Node, no dependency, everything in
// memory and synthetic. Development only; it speaks the part of the bridge's HTTP API that Philotes uses.
//   node server/scripts/bridge-dev.mjs            (listens on 0.0.0.0:${BRIDGE_DEV_PORT:-8787})
// Token: philotes-dev-bridge-token-0123456789abcdef. Sign-in: any Apple ID; password "wrong" is refused, any other
// asks for a code; the code 123456 signs in. The data routes answer not_synced for 10 s after a sign-in.
// Simulated states, without a token: POST /_dev/mode {"mode": "normal" | "expired" | "unreachable" | "not_synced"}.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

const PORT = Number(process.env.BRIDGE_DEV_PORT || 8787);
const TOKEN = "philotes-dev-bridge-token-0123456789abcdef";
const CODE = "123456";
const FIRST_SYNC_MS = 10_000;
const TRASH = "TrashFolder-CloudKit";
const DEFAULT_FOLDER = "DefaultFolder-CloudKit";
const DAY = 86_400_000;

let mode = "normal";
let session = "signed_out";
let owner = null;
let syncedAt = 0;
let smsTo = null;
const pending = { count: 0 };

const now = () => Date.now();
const iso = (ms) => new Date(ms).toISOString();
const utcMidnight = (offsetDays) => {
  const d = new Date(now() + offsetDays * DAY);
  return `${d.toISOString().slice(0, 10)}T00:00:00.000Z`;
};

const lists = [
  { id: "dev-list-home", name: "Home", color: "#FF2968", smart: false, isDefault: true },
  { id: "dev-list-work", name: "Work", color: "#1BADF8", smart: false, isDefault: false },
  { id: "dev-smart-soon", name: "Due soon", color: "#FFCC00", smart: true, isDefault: false },
];

const reminders = new Map();
let version = 0;
function addReminder(r) {
  const full = { notes: null, due: null, allDay: false, flagged: false, priority: 0, completedAt: null, parentId: null, recurring: false, listId: "dev-list-home", ...r, v: ++version };
  reminders.set(full.id, full);
}
addReminder({ id: "Reminder/DEV-0001", title: "Renew the library card", due: utcMidnight(-2), allDay: true, priority: 1 });
addReminder({ id: "Reminder/DEV-0002", title: "Buy bread and coffee", due: utcMidnight(0), allDay: true, notes: "The small bakery\nWhole grain" });
addReminder({ id: "Reminder/DEV-0003", title: "Call the plumber", due: iso(now() + 3 * 3600_000), flagged: true, priority: 5 });
addReminder({ id: "Reminder/DEV-0004", title: "Water the plants", due: iso(now() + DAY), recurring: true });
addReminder({ id: "Reminder/DEV-0005", title: "Plan the weekend trip", listId: "dev-list-home", priority: 9 });
addReminder({ id: "Reminder/DEV-0006", title: "Book the train", listId: "dev-list-home", parentId: "Reminder/DEV-0005" });
addReminder({ id: "Reminder/DEV-0007", title: "Pack the bag", listId: "dev-list-home", parentId: "Reminder/DEV-0005" });
addReminder({ id: "Reminder/DEV-0008", title: "Send the quarterly report", listId: "dev-list-work", due: iso(now() - 3600_000), priority: 1, flagged: true });
addReminder({ id: "Reminder/DEV-0009", title: "Review the slides", listId: "dev-list-work", due: iso(now() + 2 * DAY) });
addReminder({ id: "Reminder/DEV-0010", title: "Clean the desk", listId: "dev-list-work" });
addReminder({ id: "Reminder/DEV-0011", title: "Return the borrowed book", completedAt: iso(now() - 2 * DAY) });
addReminder({ id: "Reminder/DEV-0012", title: "Pay the electricity bill", listId: "dev-list-work", completedAt: iso(now() - DAY) });
const clientRefs = new Map();

const folders = [
  { id: DEFAULT_FOLDER, name: "Notes", parentId: null, isTrash: false },
  { id: "DEV-F-RECIPES", name: "Recipes", parentId: null, isTrash: false },
  { id: "DEV-F-SOUPS", name: "Soups", parentId: "DEV-F-RECIPES", isTrash: false },
  { id: "DEV-F-TRAVEL", name: "Travel", parentId: null, isTrash: false },
  { id: TRASH, name: "Recently Deleted", parentId: null, isTrash: true },
];

const run = (length, more = {}) => ({ length, style: null, indent: 0, checked: null, start: null, quote: false, bold: false, italic: false, underline: false, strike: false, link: null, attachment: null, emphasis: null, ...more });
/** Lines as [text, run options] → body and runs (each line's run covers its `\n`). */
function rich(lines) {
  const body = lines.map(([text]) => text).join("\n");
  const runs = lines.map(([text, more], i) => run(text.length + (i < lines.length - 1 ? 1 : 0), more));
  return { body, runs };
}
const notes = new Map();
function addNote(id, folderId, lines, more = {}) {
  const { body, runs } = rich(lines);
  notes.set(id, { id, folderId, title: lines[0][0], snippet: lines[1]?.[0] ?? "", body, runs, locked: false, pinned: false, modifiedAt: iso(now() - notes.size * 3600_000), createdAt: iso(now() - 30 * DAY), ...more });
}
addNote("DEV-N-0001", DEFAULT_FOLDER, [["Weekly plan", { style: 0 }], ["Errands", { style: 1 }], ["Post office", { style: 103, checked: true }], ["Pharmacy", { style: 103 }], ["Ideas", { style: 1 }], ["Read more on Sundays", { style: 100 }], ["Walk after lunch", { style: 100, indent: 1 }]], { pinned: true });
addNote("DEV-N-0002", "DEV-F-SOUPS", [["Pumpkin soup", { style: 0 }], ["Ingredients", { style: 2 }], ["Pumpkin", { style: 102 }], ["Onion", { style: 102 }], ["Stock", { style: 102 }], ["Simmer 30 minutes, then blend.", { quote: true }]]);
addNote("DEV-N-0003", "DEV-F-TRAVEL", [["Lisbon trip", { style: 0 }], ["Boarding passes saved on the phone", {}], ["Map of the old town ￼", {}], ["See the museum site", { link: "https://example.org/museum" }]]);
addNote("DEV-N-0004", DEFAULT_FOLDER, [["Wi-Fi settings", { style: 0 }], ["ssid: example-net", { style: 4 }], ["channel: 6", { style: 4 }]]);
addNote("DEV-N-0005", DEFAULT_FOLDER, [["Private journal", {}], ["", {}]], { locked: true });
addNote("DEV-N-0006", TRASH, [["Old shopping list", {}], ["Milk", { style: 101 }]]);

const etagOf = (r) => `dev-${r.v}`;
const firstSyncLeft = () => Math.max(0, syncedAt + FIRST_SYNC_MS - now());

function reminderItem(r) {
  return { id: r.id, title: r.title, notes: r.notes, due: r.due, allDay: r.allDay, flagged: r.flagged, priority: r.priority, completed: r.completedAt !== null, completedAt: r.completedAt, listId: r.listId, sectionId: null, parentId: r.parentId, hasSubtasks: [...reminders.values()].some((s) => s.parentId === r.id) };
}
function noteItem(n) {
  return { id: n.id, title: n.title, snippet: n.snippet, folderId: n.folderId, pinned: n.pinned, locked: n.locked, modifiedAt: n.modifiedAt, hasAttachments: n.body.includes("￼") };
}
const noteDetail = (n) => ({ ...noteItem(n), createdAt: n.createdAt, body: n.locked ? null : n.body, runs: n.locked ? null : n.runs });
function page(items, query) {
  const from = query.get("cursor") ? Number(/^v1:(\d+)$/.exec(query.get("cursor"))?.[1] ?? NaN) : 0;
  if (!Number.isInteger(from)) return null;
  const limit = Math.min(200, Number(query.get("limit") || 50));
  const slice = items.slice(from, from + limit);
  return { items: slice, nextCursor: from + slice.length < items.length ? `v1:${from + slice.length}` : null };
}

/** Returns [status, body]. */
function handle(method, segments, query, headers, b) {
  if (headers.authorization !== `Bearer ${TOKEN}`) return [401, { error: "bad_token" }];
  const company = String(headers["x-company-id"] ?? "").trim();
  if (!/^\d{1,18}$/.test(company)) return [400, { error: "missing_company" }];
  if (owner !== null && owner !== company) return [403, { error: "not_owner" }];
  const state = mode === "expired" && session === "alive" ? "needs_sign_in" : session;
  const key = `${method} ${segments.map((s, i) => (i > 0 && !["folders", "lists", "batch", "login", "status", "move", "trash", "restore", "resend", "sms", "code"].includes(s) ? ":id" : s)).join("/")}`;

  switch (key) {
    case "GET status":
      return [200, { state, owner, accountName: session === "alive" ? "Dev Owner" : null, awaitingCode: state === "awaiting_code", advancedProtectionWaiting: [], lastCheckAt: null, services: { notes: true, reminders: true, photos: true, drive: true, calendar: true, contacts: true } }];
    case "POST login":
      if (!b.appleId || !b.password) return [400, { error: "missing_fields" }];
      if (state === "alive") return [409, { error: "already_signed_in" }];
      if (b.password === "wrong") return [401, { error: "bad_credentials" }];
      owner = company;
      session = "awaiting_code";
      smsTo = null;
      return [200, { state: "awaiting_code", trustedDevices: 2, tooManyCodes: false, securityKey: false, phones: [{ id: 1, masked: "•• •••• ••42" }] }];
    case "POST login/resend":
      return session === "awaiting_code" ? [200, { ok: true }] : [409, { error: "no_login" }];
    case "POST login/sms":
      if (session !== "awaiting_code") return [409, { error: "no_login" }];
      smsTo = b.phoneId;
      return [200, { ok: true }];
    case "POST login/code":
      if (!/^\d{6}$/.test(String(b.code ?? ""))) return [400, { error: "bad_code_format" }];
      if (session !== "awaiting_code") return [409, { error: "no_login" }];
      if (b.code !== CODE || (smsTo !== null && b.phoneId !== smsTo)) return [401, { error: "bad_code" }];
      session = "alive";
      mode = mode === "expired" ? "normal" : mode;
      syncedAt = now();
      return [200, { state: "alive" }];
    case "POST logout":
      session = "signed_out";
      owner = null;
      return [200, { state: "signed_out" }];
    case "GET sync/status": {
      const entry = (service) => ({ service, lastOkAt: firstSyncLeft() > 0 ? null : iso(syncedAt + FIRST_SYNC_MS), lastErrorAt: null, lastError: null, running: firstSyncLeft() > 0, nextAt: iso(now() + 900_000), counts: null });
      return [200, { services: [entry("notes"), { ...entry("reminders"), outbox: { pending: pending.count, retrying: 0, refusedCount: 0, refused: [] } }] }];
    }
    case "POST sync":
      if (state !== "alive") return [409, { error: "not_connected" }];
      pending.count = 0;
      return [202, { ok: true, service: b.service }];
  }

  const service = segments[0];
  if (service !== "reminders" && service !== "notes") return [404, { error: "not_found" }];
  if (session === "signed_out" || session === "awaiting_code" || firstSyncLeft() > 0) return [409, { error: "not_synced" }];
  // A reminder write only changes the copy and is queued; a note write needs a live session.
  if (service === "notes" && method !== "GET" && state !== "alive") return [409, { error: "not_connected" }];

  switch (key) {
    case "GET reminders/lists":
      return [200, lists.map((l) => ({ ...l, count: [...reminders.values()].filter((r) => r.listId === l.id && !r.completedAt).length, sections: [] }))];
    case "GET reminders": {
      const view = query.get("view") || "all";
      let items = [...reminders.values()].filter((r) => (view === "completed" ? r.completedAt : !r.completedAt));
      if (view === "today") items = items.filter((r) => r.due && Date.parse(r.due) < now() + DAY);
      if (view === "scheduled") items = items.filter((r) => r.due);
      if (view === "flagged") items = items.filter((r) => r.flagged);
      const list = query.get("list");
      if (list === "dev-smart-soon") items = items.filter((r) => r.due && Date.parse(r.due) < now() + 3 * DAY);
      else if (list) items = items.filter((r) => r.listId === list);
      const q = query.get("q")?.toLowerCase();
      if (q) items = items.filter((r) => `${r.title}\n${r.notes ?? ""}`.toLowerCase().includes(q));
      items.sort((a, b2) => (a.due ?? "9").localeCompare(b2.due ?? "9"));
      const out = page(items.map(reminderItem), query);
      return out ? [200, out] : [400, { error: "bad_cursor" }];
    }
    case "GET reminders/batch": {
      const ids = (query.get("ids") ?? "").split(",").filter(Boolean);
      if (!ids.length) return [400, { error: "bad_query" }];
      const items = [];
      const missing = [];
      for (const id of ids) {
        const r = reminders.get(id);
        if (r && !r.parentId) items.push({ id, listId: r.listId, title: r.title, notes: r.notes, dueAt: r.due, allDay: r.allDay, priority: r.priority, completed: !!r.completedAt, completedAt: r.completedAt, recurring: r.recurring, etag: etagOf(r) });
        else missing.push(id);
      }
      return [200, { items, missing }];
    }
    case "GET reminders/:id": {
      const r = reminders.get(segments[1]);
      if (!r) return [404, { error: "not_found" }];
      return [200, { ...reminderItem(r), subtasks: [...reminders.values()].filter((s) => s.parentId === r.id).map(reminderItem) }];
    }
    case "POST reminders": {
      const known = clientRefs.get(b.clientRef);
      if (known) return reminders.has(known) ? [200, { id: known, etag: etagOf(reminders.get(known)) }] : [410, { error: "gone" }];
      if (!lists.some((l) => l.id === b.listId && !l.smart)) return [404, { error: "list_not_found" }];
      const id = `Reminder/${randomUUID().toUpperCase()}`;
      const due = typeof b.dueAt === "string" ? (b.allDay ? `${b.dueAt}T00:00:00.000Z` : b.dueAt) : null;
      addReminder({ id, listId: b.listId, title: String(b.title).trim(), notes: b.notes ?? null, due, allDay: b.allDay === true, priority: b.priority ?? 0 });
      clientRefs.set(b.clientRef, id);
      pending.count += 1;
      return [200, { id, etag: etagOf(reminders.get(id)) }];
    }
    case "PATCH reminders/:id": {
      const r = reminders.get(segments[1]);
      if (!r || r.parentId) return [404, { error: "not_found" }];
      if (b.baseEtag && b.baseEtag !== etagOf(r)) return [409, { error: "conflict", detail: etagOf(r) }];
      if (typeof b.title === "string") r.title = b.title.trim();
      if ("notes" in b) r.notes = b.notes || null;
      if ("dueAt" in b) {
        r.allDay = b.allDay === true;
        r.due = typeof b.dueAt === "string" ? (r.allDay ? `${b.dueAt}T00:00:00.000Z` : b.dueAt) : null;
      }
      if (typeof b.priority === "number") r.priority = b.priority;
      let advanced = false;
      if (b.completed === true && r.recurring && r.due) {
        r.due = iso(Date.parse(r.due) + DAY);
        advanced = true;
      } else if (typeof b.completed === "boolean") r.completedAt = b.completed ? iso(now()) : null;
      r.v = ++version;
      pending.count += 1;
      return [200, { etag: etagOf(r), ...(advanced ? { advanced: true, dueAt: r.due } : {}) }];
    }
    case "DELETE reminders/:id": {
      const r = reminders.get(segments[1]);
      if (!r || r.parentId) return [404, { error: "not_found" }];
      for (const s of [...reminders.values()]) if (s.id === r.id || s.parentId === r.id) reminders.delete(s.id);
      pending.count += 1;
      return [200, { deleted: true }];
    }
    case "GET notes/folders":
      return [200, folders.map((f) => ({ ...f, count: [...notes.values()].filter((n) => n.folderId === f.id).length }))];
    case "GET notes": {
      const folder = query.get("folder");
      const q = query.get("q")?.toLowerCase();
      let items = [...notes.values()].filter((n) => (folder ? n.folderId === folder : n.folderId !== TRASH));
      if (q) items = items.filter((n) => n.folderId !== TRASH && !n.locked && `${n.title}\n${n.body}`.toLowerCase().includes(q));
      items.sort((a, b2) => Number(b2.pinned) - Number(a.pinned) || b2.modifiedAt.localeCompare(a.modifiedAt));
      const out = page(items.map(noteItem), query);
      return out ? [200, out] : [400, { error: "bad_cursor" }];
    }
    case "GET notes/:id": {
      const n = notes.get(segments[1]);
      return n ? [200, noteDetail(n)] : [404, { error: "not_found" }];
    }
    case "POST notes": {
      const folder = b.folder || DEFAULT_FOLDER;
      if (!folders.some((f) => f.id === folder && !f.isTrash)) return [400, { error: "bad_folder" }];
      if (!notes.has(b.id)) {
        const lines = String(b.body).split("\n").map((text) => [text, {}]);
        addNote(b.id, folder, lines, { modifiedAt: iso(now()), createdAt: iso(now()) });
      }
      return [200, { ...noteDetail(notes.get(b.id)), ok: true }];
    }
    case "POST notes/:id/move":
    case "POST notes/:id/trash":
    case "POST notes/:id/restore": {
      const how = segments[2];
      const n = notes.get(segments[1]);
      if (!n) return [404, { error: "not_found" }];
      const to = how === "trash" ? TRASH : b.folder || (how === "restore" ? DEFAULT_FOLDER : "");
      if (how !== "trash" && !folders.some((f) => f.id === to && !f.isTrash)) return [400, { error: "bad_folder" }];
      if (how === "move" && n.folderId === TRASH) return [409, { error: "in_trash" }];
      if (how === "restore" && n.folderId !== TRASH && n.folderId !== to) return [409, { error: "not_in_trash" }];
      n.folderId = to;
      n.modifiedAt = iso(now());
      return [200, { ok: true, folderId: to }];
    }
  }
  // Permanent deletes, saves, attachments, folder changes, Drive and Photos are not offered here.
  return [404, { error: "not_found" }];
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://bridge-dev");
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    let body;
    try {
      const text = Buffer.concat(chunks).toString("utf8");
      body = text ? JSON.parse(text) : {};
    } catch {
      return send(res, 400, { error: "bad_body" });
    }
    if (req.method === "POST" && url.pathname === "/_dev/mode") {
      if (!["normal", "expired", "unreachable", "not_synced"].includes(body.mode)) return send(res, 400, { error: "bad_mode" });
      mode = body.mode === "not_synced" ? "normal" : body.mode;
      if (body.mode === "not_synced") syncedAt = now();
      console.log(`bridge-dev: mode ${body.mode}`);
      return send(res, 200, { mode: body.mode });
    }
    if (url.pathname === "/health") return send(res, 200, { ok: true, version: "dev" });
    // "Unreachable": the connection closes without an answer.
    if (mode === "unreachable") return req.socket.destroy();
    const segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const [status, answer] = handle(req.method ?? "GET", segments, url.searchParams, req.headers, body ?? {});
    send(res, status, answer);
  });
});

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

server.listen(PORT, "0.0.0.0", () => console.log(`bridge-dev: listening on 0.0.0.0:${PORT} (token ${TOKEN}, code ${CODE})`));
