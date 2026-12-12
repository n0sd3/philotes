// A fake iCloud bridge for looking at the Apple Reminders, Notes, Drive and Photos screens: plain Node, no dependency,
// everything in memory and synthetic (images are drawn in code). Development only; it speaks the part of the bridge's
// HTTP API that Philotes uses.
//   node server/scripts/bridge-dev.mjs            (listens on 0.0.0.0:${BRIDGE_DEV_PORT:-8787})
// Token: philotes-dev-bridge-token-0123456789abcdef. Sign-in: any Apple ID; password "wrong" is refused, any other
// asks for a code; the code 123456 signs in. The data routes answer not_synced for 10 s after a sign-in.
// Simulated states, without a token: POST /_dev/mode {"mode": ...}
//   normal       everything answers
//   expired      the session needs a new sign-in (lists from the copy; Drive folders already opened, stale; cached thumbnails)
//   away         the bridge lost Apple for a while (same answers as expired, state "away")
//   unreachable  every connection closes without an answer
//   not_synced   the first sync starts again (10 s)
//   cut          every file and image stops half-way (the browser must see a failed transfer), and an upload is
//                stored but never answered (Philotes reports "may have happened")
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { crc32, deflateSync } from "node:zlib";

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

// ---- Drive ----

const ROOT = "root";
const UPLOAD_MAX = 50_000_000;
const text = (s) => Buffer.from(s, "utf8");
const driveItems = new Map();
let driveVersion = 0;
function addDrive(id, parentId, name, kind, bytes = null, more = {}) {
  driveItems.set(id, { id, parentId, name, kind, bytes, modifiedAt: iso(now() - driveItems.size * 5 * 3600_000), v: ++driveVersion, trashedAt: null, openedAt: null, ...more });
}
addDrive("FOLDER::dev::documents", ROOT, "Documents", "folder");
addDrive("FOLDER::dev::taxes", "FOLDER::dev::documents", "Taxes", "folder");
addDrive("FOLDER::dev::taxes-2025", "FOLDER::dev::taxes", "2025", "folder");
addDrive("FOLDER::dev::travel", ROOT, "Travel", "folder");
addDrive("FOLDER::dev::empty", ROOT, "Empty folder", "folder");
addDrive("FILE::dev::readme", ROOT, "Read me.txt", "file", text("Files kept in iCloud Drive.\nThis one is plain text.\n"), { openedAt: iso(now() - 3600_000) });
addDrive("FILE::dev::list", ROOT, "Shopping list.md", "file", text("# Shopping\n\n- bread\n- coffee\n"), { openedAt: iso(now() - 2 * DAY) });
addDrive("FILE::dev::receipt", "FOLDER::dev::taxes-2025", "Receipt 0412.pdf", "file", text("%PDF-1.4\n% a synthetic placeholder, not a real PDF\n%%EOF\n"), { openedAt: iso(now() - 3 * DAY) });
addDrive("FILE::dev::map", "FOLDER::dev::travel", "Old town map.png", "file", null, { draw: [640, 480, [70, 140, 200]] });
addDrive("FILE::dev::drawing", ROOT, "Drawing.svg", "file", text('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert("svg")</script></svg>'));
addDrive("FILE::dev::page", ROOT, "Saved page.html", "file", text('<!doctype html><script>alert("html")</script>'));
// A name built to deceive: a path, a right-to-left override that shows "exe.txt" backwards, and a control character.
addDrive("FILE::dev::hostile", ROOT, "../invoice\u202etxt.exe\u0007", "file", text("not a program\n"));
addDrive("FILE::dev::large", "FOLDER::dev::travel", "Large archive.zip", "file", Buffer.alloc(3 * 1024 * 1024, 7));
addDrive("FILE::dev::old", ROOT, "Old draft.txt", "file", text("an old draft\n"), { trashedAt: iso(now() - 4 * DAY) });
const driveOpened = new Set();

const driveEtag = (i) => `dev-e-${i.v}`;
const driveBytes = (i) => i.bytes ?? png(...i.draw);
const live = (i) => i.trashedAt === null;
const childrenOf = (folder) => [...driveItems.values()].filter((i) => live(i) && i.parentId === folder);
const sameName = (a, b2) => a.trim().normalize("NFC").toLowerCase() === b2.trim().normalize("NFC").toLowerCase();
const nameTaken = (folder, name, except) => childrenOf(folder).some((i) => i.id !== except && sameName(i.name, name));
const isFolder = (id) => id === ROOT || (driveItems.get(id)?.kind === "folder" && live(driveItems.get(id)));
// eslint-disable-next-line no-control-regex
const badName = (name) => typeof name !== "string" || !name.trim() || name.trim().startsWith(".") || /[/:\u0000-\u001f]/.test(name);
function driveItem(i) {
  return { id: i.id, name: i.name, kind: i.kind, size: i.kind === "file" ? driveBytes(i).length : null, modifiedAt: i.modifiedAt, ext: i.kind === "file" && i.name.includes(".") ? i.name.split(".").pop().toLowerCase() : null, etag: driveEtag(i) };
}
function drivePath(folder) {
  const steps = [];
  for (let cur = folder; cur !== ROOT; cur = driveItems.get(cur).parentId) steps.unshift({ id: cur, name: driveItems.get(cur).name });
  return [{ id: ROOT, name: "iCloud Drive" }, ...steps];
}
const inside = (id, folder) => {
  for (let cur = folder; cur !== ROOT; cur = driveItems.get(cur).parentId) if (cur === id) return true;
  return false;
};
const TYPES = { txt: "text/plain", md: "text/markdown", pdf: "application/pdf", png: "image/png", zip: "application/zip" };

// ---- Photos ----

/** A PNG drawn in code: diagonal bands of one colour. */
function png(width, height, [r, g, b]) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    for (let x = 0; x < width; x++) {
      const shade = Math.floor((x + y) / Math.max(8, width / 10)) % 2 ? 1 : 0.8;
      raw.set([Math.round(r * shade), Math.round(g * shade), Math.round(b * shade)], row + 1 + x * 3);
    }
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const PALETTE = [[231, 111, 81], [244, 162, 97], [233, 196, 106], [42, 157, 143], [38, 70, 83], [131, 56, 236], [58, 134, 255], [255, 0, 110]];
// Forty photos over about five months, newest first; one video, some favourites and screenshots.
const photos = Array.from({ length: 40 }, (_, i) => {
  const landscape = i % 3 !== 1;
  return { id: `DEV-PHOTO-${String(i + 1).padStart(3, "0")}`, takenAt: iso(now() - (i * 3.8 + 0.3) * DAY), kind: i === 6 ? "video" : "photo", width: landscape ? 4032 : 3024, height: landscape ? 3024 : 4032, favorite: i % 6 === 0, screenshot: i % 11 === 4, color: PALETTE[i % PALETTE.length], durationMs: i === 6 ? 14_200 : null };
});
const ids = (from, to) => photos.slice(from, to).map((p) => p.id);
const albums = [
  { id: "DEV-ALBUM-SUMMER", name: "Summer", photoIds: ids(0, 14) },
  { id: "DEV-ALBUM-FAMILY", name: "Family", photoIds: [...ids(10, 16), ...ids(30, 34)] },
  { id: "DEV-ALBUM-RECEIPTS", name: "Receipts", photoIds: [] },
];
const thumbsCached = new Set();
function photoItem(p) {
  return { id: p.id, takenAt: p.takenAt, kind: p.kind, width: p.width, height: p.height, favorite: p.favorite, ...(p.kind === "video" ? { durationMs: p.durationMs } : {}) };
}
function photoPage(list, query) {
  const cursor = query.get("cursor");
  const m = cursor ? /^v2:([0-9a-f]{8})$/.exec(cursor) : null;
  if (cursor && !m) return [400, { error: "bad_cursor" }];
  const from = m ? parseInt(m[1], 16) : 0;
  const limit = Math.min(200, Number(query.get("limit") || 50));
  const slice = list.slice(from, from + limit);
  return [200, { items: slice.map(photoItem), nextCursor: from + slice.length < list.length ? `v2:${(from + slice.length).toString(16).padStart(8, "0")}` : null }];
}
const scaled = (p, long) => (p.width >= p.height ? [long, Math.round((long * p.height) / p.width)] : [Math.round((long * p.width) / p.height), long]);
const bytes = (data, type, name = null) => ({ bytes: data, type, disposition: name ? `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}` : null });

/** The Drive and Photos routes; what each answers per session state follows the bridge. */
function filesAndPhotos(key, segments, query, b) {
  const state = currentState();
  const isAlive = state === "alive";
  const service = segments[0];
  if (key === "GET drive/storage") {
    if (!isAlive) return [409, { error: "not_connected" }];
    const used = [...driveItems.values()].reduce((sum, i) => sum + (i.kind === "file" ? driveBytes(i).length : 0), 0);
    return [200, { usedBytes: 41_234_567_890 + used, totalBytes: 214_748_364_800 }];
  }
  if (session === "signed_out" || session === "awaiting_code" || firstSyncLeft() > 0) return [409, { error: "not_synced" }];

  if (service === "photos") {
    const photo = photos.find((p) => p.id === segments[1]);
    switch (key) {
      case "GET photos/counts":
        return [200, { all: photos.length, favorites: photos.filter((p) => p.favorite).length, videos: photos.filter((p) => p.kind === "video").length, screenshots: photos.filter((p) => p.screenshot).length, albums: albums.map((a) => ({ id: a.id, name: a.name, count: a.photoIds.length })) }];
      case "GET photos": {
        const view = query.get("view") || "all";
        const pick = { all: () => true, favorites: (p) => p.favorite, videos: (p) => p.kind === "video", screenshots: (p) => p.screenshot }[view];
        if (!pick) return [400, { error: "bad_query" }];
        return photoPage(photos.filter(pick), query);
      }
      case "GET photos/albums/:id": {
        const album = albums.find((a) => a.id === segments[2]);
        if (!album) return [404, { error: "not_found" }];
        return photoPage(album.photoIds.map((id) => photos.find((p) => p.id === id)), query);
      }
      case "GET photos/:id/thumb": {
        if (!photo) return [404, { error: "not_found" }];
        const size = query.get("size") || "s";
        if (size !== "s" && size !== "m") return [400, { error: "bad_query" }];
        if (!isAlive && !thumbsCached.has(`${photo.id}:${size}`)) return [409, { error: "not_connected" }];
        thumbsCached.add(`${photo.id}:${size}`);
        return bytes(png(...scaled(photo, size === "s" ? 120 : 360), photo.color), "image/png");
      }
      case "GET photos/:id/full":
        if (!photo) return [404, { error: "not_found" }];
        if (!isAlive) return [409, { error: "not_connected" }];
        return bytes(png(...scaled(photo, 1600), photo.color), "image/png");
      case "GET photos/:id/original": {
        if (!photo) return [404, { error: "not_found" }];
        if (!isAlive) return [409, { error: "not_connected" }];
        const n = 1000 + photos.indexOf(photo);
        if (photo.kind === "video") return bytes(text("a synthetic placeholder, not a playable video\n"), "video/quicktime", `IMG_${n}.MOV`);
        return bytes(png(...scaled(photo, 2400), photo.color), "image/png", `IMG_${n}.PNG`);
      }
    }
    return [404, { error: "not_found" }];
  }

  // Outside a live session, only a folder already opened is served (from the last copy, marked stale).
  const parent = query.get("parent") || ROOT;
  if (!isAlive && !(key === "GET drive/items" && driveOpened.has(parent))) return [409, { error: "not_connected" }];
  const item = driveItems.get(segments[2]);
  const changed = () => !item || b.etag !== driveEtag(item);
  const touch = (i) => {
    i.v = ++driveVersion;
    i.modifiedAt = iso(now());
  };
  switch (key) {
    case "GET drive/items": {
      if (parent !== ROOT && !driveItems.has(parent)) return [404, { error: "not_found" }];
      if (!isFolder(parent)) return [400, { error: "bad_query" }];
      if (isAlive) driveOpened.add(parent);
      const items = childrenOf(parent).sort((x, y) => Number(y.kind === "folder") - Number(x.kind === "folder") || x.name.localeCompare(y.name));
      return [200, { items: items.map(driveItem), path: drivePath(parent), ...(isAlive ? {} : { stale: true }) }];
    }
    case "GET drive/recents":
      return [200, { items: [...driveItems.values()].filter((i) => live(i) && i.openedAt).sort((x, y) => y.openedAt.localeCompare(x.openedAt)).map((i) => ({ ...driveItem(i), openedAt: i.openedAt })) }];
    case "GET drive/trash":
      return [200, { items: [...driveItems.values()].filter((i) => !live(i)).map((i) => ({ ...driveItem(i), expiresAt: iso(Date.parse(i.trashedAt) + 30 * DAY) })) }];
    case "GET drive/items/:id/download": {
      if (!item || !live(item)) return [404, { error: "not_found" }];
      if (item.kind !== "file") return [400, { error: "bad_query" }];
      item.openedAt = iso(now());
      const ext = item.name.split(".").pop().toLowerCase();
      return bytes(driveBytes(item), TYPES[ext] ?? "application/octet-stream", item.name);
    }
    case "POST drive/folders": {
      const into = typeof b.parent === "string" && b.parent ? b.parent : ROOT;
      if (badName(b.name)) return [400, { error: "bad_name" }];
      if (!isFolder(into)) return [404, { error: "not_found" }];
      if (nameTaken(into, b.name)) return [409, { error: "name_taken" }];
      const id = `FOLDER::dev::${randomUUID()}`;
      addDrive(id, into, b.name.trim().normalize("NFC"), "folder", null, { modifiedAt: iso(now()) });
      return [200, { item: driveItem(driveItems.get(id)) }];
    }
    case "POST drive/items/:id/rename":
      if (!item || !live(item)) return [404, { error: "not_found" }];
      if (badName(b.name)) return [400, { error: "bad_name" }];
      if (changed()) return [409, { error: "changed" }];
      if (nameTaken(item.parentId, b.name, item.id)) return [409, { error: "name_taken" }];
      item.name = b.name.trim().normalize("NFC");
      touch(item);
      return [200, { ok: true }];
    case "POST drive/items/:id/move": {
      if (!item || !live(item)) return [404, { error: "not_found" }];
      const to = String(b.destination ?? "");
      if (!isFolder(to)) return [404, { error: "not_found" }];
      if (to === item.parentId || inside(item.id, to)) return [400, { error: "bad_destination" }];
      if (changed()) return [409, { error: "changed" }];
      if (nameTaken(to, item.name)) return [409, { error: "name_taken" }];
      item.parentId = to;
      touch(item);
      return [200, { ok: true }];
    }
    case "POST drive/items/:id/trash":
      if (!item || !live(item)) return [404, { error: "not_found" }];
      if (changed()) return [409, { error: "changed" }];
      item.trashedAt = iso(now());
      return [200, { ok: true }];
    case "POST drive/trash/:id/restore":
      if (!item || live(item)) return [404, { error: "not_found" }];
      if (changed()) return [409, { error: "changed" }];
      if (!isFolder(item.parentId)) item.parentId = ROOT;
      if (nameTaken(item.parentId, item.name)) return [409, { error: "name_taken" }];
      item.trashedAt = null;
      return [200, { ok: true }];
  }
  return [404, { error: "not_found" }];
}

/** `POST /drive/upload?parent&name`: the body is the file; refused past the cap while it arrives. */
function receiveUpload(req, res, url) {
  const refused = authorize(req.headers);
  if (refused) {
    req.resume();
    return send(res, ...refused);
  }
  const declared = Number(req.headers["content-length"]);
  if (!(declared >= 0) || declared > UPLOAD_MAX) {
    req.resume();
    return send(res, declared > UPLOAD_MAX ? 413 : 400, { error: declared > UPLOAD_MAX ? "too_large" : "bad_body" });
  }
  const chunks = [];
  let received = 0;
  req.on("data", (c) => {
    received += c.length;
    chunks.push(c);
  });
  req.on("end", () => {
    const parent = url.searchParams.get("parent") || ROOT;
    const name = url.searchParams.get("name");
    if (received !== declared) return send(res, 400, { error: "bad_body" });
    if (session === "signed_out" || session === "awaiting_code" || firstSyncLeft() > 0) return send(res, 409, { error: "not_synced" });
    if (currentState() !== "alive") return send(res, 409, { error: "not_connected" });
    if (badName(name)) return send(res, 400, { error: "bad_name" });
    if (!isFolder(parent)) return send(res, 404, { error: "not_found" });
    if (nameTaken(parent, name)) return send(res, 409, { error: "name_taken" });
    const id = `FILE::dev::${randomUUID()}`;
    addDrive(id, parent, name.trim().normalize("NFC"), "file", Buffer.concat(chunks), { modifiedAt: iso(now()) });
    console.log(`bridge-dev: upload stored (${received} bytes)`);
    // "cut": the file is stored, but the answer never comes.
    if (mode === "cut") return req.socket.destroy();
    send(res, 200, { item: driveItem(driveItems.get(id)) });
  });
}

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

/** The session as the bridge reports it, bent by the simulated mode. */
function currentState() {
  if (session !== "alive") return session;
  return mode === "expired" ? "needs_sign_in" : mode === "away" ? "away" : session;
}

/** The token and the owner header: a refusal as [status, body], or null. */
function authorize(headers) {
  if (headers.authorization !== `Bearer ${TOKEN}`) return [401, { error: "bad_token" }];
  const company = String(headers["x-company-id"] ?? "").trim();
  if (!/^\d{1,18}$/.test(company)) return [400, { error: "missing_company" }];
  if (owner !== null && owner !== company) return [403, { error: "not_owner" }];
  return null;
}

const WORDS = ["folders", "lists", "batch", "login", "status", "move", "trash", "restore", "resend", "sms", "code", "items", "recents", "storage", "download", "rename", "upload", "counts", "albums", "thumb", "full", "original"];

/** Returns [status, body], or a byte answer {bytes, type, disposition}. */
function handle(method, segments, query, headers, b) {
  const refused = authorize(headers);
  if (refused) return refused;
  const company = String(headers["x-company-id"] ?? "").trim();
  const state = currentState();
  const key = `${method} ${segments.map((s, i) => (i > 0 && !WORDS.includes(s) ? ":id" : s)).join("/")}`;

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
      return [200, { services: [entry("notes"), { ...entry("reminders"), outbox: { pending: pending.count, retrying: 0, refusedCount: 0, refused: [] } }, entry("drive"), entry("photos")] }];
    }
    case "POST sync":
      if (state !== "alive") return [409, { error: "not_connected" }];
      pending.count = 0;
      return [202, { ok: true, service: b.service }];
  }

  const service = segments[0];
  if (service === "drive" || service === "photos") return filesAndPhotos(key, segments, query, b);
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
  // Permanent deletes, saves, attachments and folder changes are not offered here.
  return [404, { error: "not_found" }];
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://bridge-dev");
  if (mode === "unreachable" && url.pathname !== "/_dev/mode" && url.pathname !== "/health") return req.socket.destroy();
  if (req.method === "POST" && url.pathname === "/drive/upload") return receiveUpload(req, res, url);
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
      if (!["normal", "expired", "away", "unreachable", "not_synced", "cut"].includes(body.mode)) return send(res, 400, { error: "bad_mode" });
      mode = body.mode === "not_synced" ? "normal" : body.mode;
      if (body.mode === "not_synced") syncedAt = now();
      console.log(`bridge-dev: mode ${body.mode}`);
      return send(res, 200, { mode: body.mode });
    }
    if (url.pathname === "/health") return send(res, 200, { ok: true, version: "dev" });
    // "Unreachable": the connection closes without an answer.
    if (mode === "unreachable") return req.socket.destroy();
    const segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const answer = handle(req.method ?? "GET", segments, url.searchParams, req.headers, body ?? {});
    if (Array.isArray(answer)) return send(res, ...answer);
    sendBytes(res, answer);
  });
});

function sendBytes(res, { bytes: data, type, disposition }) {
  res.writeHead(200, { "content-type": type, "content-length": data.length, "x-content-type-options": "nosniff", "cache-control": "private, no-store", ...(disposition ? { "content-disposition": disposition } : {}) });
  if (mode !== "cut") return res.end(data);
  // "cut": half the bytes, then the connection drops.
  res.write(data.subarray(0, Math.max(1, data.length >> 1)), () => setTimeout(() => res.socket?.destroy(), 50));
}

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

server.listen(PORT, "0.0.0.0", () => console.log(`bridge-dev: listening on 0.0.0.0:${PORT} (token ${TOKEN}, code ${CODE})`));
