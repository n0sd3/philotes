// The owner's Apple Reminders, read and changed live through the bridge. The bridge writes its local copy and queues
// the change for Apple, so a write here has no "Apple did not answer" case; only Philotes' own deadline can leave
// it unknown (504). Titles, notes and searches are never logged.
import type {
  AppleDueInput,
  ApplePriority,
  AppleReminder,
  AppleReminderCreateInput,
  AppleReminderDetail,
  AppleReminderListAnswer,
  AppleReminderPage,
  AppleReminderParams,
  AppleReminderRef,
  AppleReminderUpdateInput,
  AppleReminderUpdateResult,
} from "@philotes/shared";
import { BRIDGE_LIMITS, type BridgeContext, BridgeError, type BridgeRequest } from "../../bridge/client.js";
import { appleNotFound, contractError, reminderChanged, toAppError, unconfirmed } from "../../bridge/errors.js";
import { fromReminderId, isBridgeId, toReminderId } from "../../bridge/reminderIds.js";
import type { BridgeRuntime } from "../../bridge/runtime.js";
import { cursor, isObject, LISTED_ETAG, type RawReminder, readAll, readBatch, readReminder, readReminderList } from "../../bridge/shapes.js";
import { dayOfInstant, ianaZone, instantToWall, UTC_ZONE, wallToInstant, type Zone } from "../../dav/zones.js";
import { validationError } from "../../lib/errors.js";
import { accountTimeZone } from "../dates/service.js";

const DAY_MS = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

async function accountZone(bridge: BridgeRuntime): Promise<Zone> {
  return ianaZone(await accountTimeZone(bridge.db)) ?? UTC_ZONE;
}

/** Apple's scale read: 0 none, 1–4 high, 5 medium, 6–9 low; anything else none. */
export function readPriority(value: number): ApplePriority {
  if (!Number.isInteger(value)) return "none";
  if (value >= 1 && value <= 4) return "high";
  if (value === 5) return "medium";
  if (value >= 6 && value <= 9) return "low";
  return "none";
}

const PRIORITY_VALUE: Record<ApplePriority, number> = { none: 0, high: 1, medium: 5, low: 9 };

function toReminder(raw: RawReminder, version: { etag: string; recurring: boolean } | undefined, zone: Zone, now: number, listed = false): AppleReminder {
  let dueDate: string | null = null;
  let dueTime: string | null = null;
  let overdue = false;
  if (raw.due !== null) {
    if (raw.allDay) {
      // Apple stores an all-day date as midnight UTC of that date, whatever the zone: never shifted.
      dueDate = isoDay(raw.due);
      overdue = dueDate < isoDay(dayOfInstant(now, zone) * DAY_MS);
    } else {
      const wall = new Date(instantToWall(raw.due, zone)).toISOString();
      dueDate = wall.slice(0, 10);
      dueTime = wall.slice(11, 16);
      overdue = raw.due < now;
    }
  }
  const etag = raw.parentBridgeId === null && version ? (listed ? LISTED_ETAG + version.etag : version.etag) : null;
  return {
    id: toReminderId(raw.bridgeId),
    listId: raw.listId,
    parentId: raw.parentBridgeId === null ? null : toReminderId(raw.parentBridgeId),
    title: raw.title,
    notes: raw.notes,
    dueDate,
    dueTime,
    overdue: !raw.completed && overdue,
    priority: readPriority(raw.priority),
    flagged: raw.flagged,
    completed: raw.completed,
    completedAt: raw.completedAt,
    recurring: version?.recurring ?? false,
    hasSubtasks: raw.hasSubtasks,
    etag,
    editable: etag !== null,
  };
}

function logDropped(bridge: BridgeRuntime, what: string, dropped: number): void {
  if (dropped > 0) bridge.log.warn({ what, dropped }, "bridge: items dropped by the allow-list");
}

/** The etags of top-level reminders, from one batch call (at most 100 ids). */
async function versions(bridge: BridgeRuntime, ctx: BridgeContext, ids: string[]) {
  if (ids.length === 0) return readBatch({});
  return readBatch(await bridge.ask({ method: "GET", path: "/reminders/batch", query: { ids: ids.join(",") }, timeoutMs: BRIDGE_LIMITS.readMs, maxBytes: BRIDGE_LIMITS.smallMaxBytes }, "reminder", ctx));
}

export async function listLists(bridge: BridgeRuntime): Promise<AppleReminderListAnswer> {
  const raw = await bridge.ask({ method: "GET", path: "/reminders/lists", timeoutMs: BRIDGE_LIMITS.readMs, maxBytes: BRIDGE_LIMITS.listMaxBytes }, "list");
  if (!Array.isArray(raw)) throw contractError();
  const { items, dropped } = readAll(raw, readReminderList);
  logDropped(bridge, "reminder list", dropped);
  return { items };
}

export async function listReminders(bridge: BridgeRuntime, params: AppleReminderParams): Promise<AppleReminderPage> {
  const ctx = await bridge.open();
  const raw = await bridge.ask(
    {
      method: "GET",
      path: "/reminders",
      query: { view: params.view, list: params.list, q: params.q, limit: BRIDGE_LIMITS.pageSize, cursor: params.cursor },
      timeoutMs: BRIDGE_LIMITS.readMs,
      maxBytes: BRIDGE_LIMITS.pageMaxBytes,
    },
    "list",
    ctx,
  );
  if (!isObject(raw)) throw contractError();
  const { items, dropped } = readAll(raw.items, readReminder);
  logDropped(bridge, "reminder", dropped);
  const top = items.filter((r) => r.parentBridgeId === null).map((r) => r.bridgeId);
  const [batch, zone] = await Promise.all([versions(bridge, ctx, top.slice(0, 100)), accountZone(bridge)]);
  const now = bridge.now();
  return { items: items.map((r) => toReminder(r, batch.missing.has(r.bridgeId) ? undefined : batch.found.get(r.bridgeId), zone, now, true)), nextCursor: cursor(raw.nextCursor) };
}

export async function getReminder(bridge: BridgeRuntime, id: string): Promise<AppleReminderDetail> {
  const bridgeId = fromReminderId(id);
  const ctx = await bridge.open();
  // The etag first, the content after, in sequence: a change in between leaves a stale etag, so an edit built from
  // this detail gets a conflict instead of silently overwriting the newer text.
  const batch = await versions(bridge, ctx, [bridgeId]);
  const [raw, zone] = await Promise.all([
    bridge.ask({ method: "GET", path: `/reminders/${encodeURIComponent(bridgeId)}`, timeoutMs: BRIDGE_LIMITS.readMs, maxBytes: BRIDGE_LIMITS.pageMaxBytes }, "reminder", ctx),
    accountZone(bridge),
  ]);
  const item = readReminder(raw);
  if (!item || !isObject(raw) || item.bridgeId !== bridgeId) throw contractError();
  const subs = readAll(raw.subtasks, readReminder);
  logDropped(bridge, "subtask", subs.dropped);
  const now = bridge.now();
  return { ...toReminder(item, batch.found.get(item.bridgeId), zone, now), subtasks: subs.items.map((s) => toReminder({ ...s, parentBridgeId: s.parentBridgeId ?? item.bridgeId }, undefined, zone, now)) };
}

/** `dueAt` and `allDay` as the bridge takes them. A time in the spring gap moves forward by the gap. */
function dueFields(due: AppleDueInput | null, zone: Zone): { dueAt: string | null; allDay?: boolean } {
  if (due === null) return { dueAt: null };
  if (due.time === null) return { dueAt: due.date, allDay: true };
  const wall = Date.parse(`${due.date}T${due.time}:00Z`);
  return { dueAt: new Date(wallToInstant(wall, zone)).toISOString(), allDay: false };
}

/** A write: the deadline passing means the change may or may not have been queued. */
async function write(bridge: BridgeRuntime, request: Omit<BridgeRequest, "timeoutMs">, ctx?: BridgeContext): Promise<unknown> {
  try {
    return await bridge.send({ ...request, timeoutMs: BRIDGE_LIMITS.reminderWriteMs, maxBytes: BRIDGE_LIMITS.smallMaxBytes }, ctx);
  } catch (error) {
    if (!(error instanceof BridgeError)) throw error;
    if (error.transport && error.code === "timeout") throw unconfirmed();
    throw toAppError(error, "reminder");
  }
}

export async function createReminder(bridge: BridgeRuntime, input: AppleReminderCreateInput): Promise<AppleReminderRef> {
  const zone = await accountZone(bridge);
  const body = {
    listId: input.listId,
    title: input.title,
    ...(input.notes ? { notes: input.notes } : {}),
    ...(input.due ? dueFields(input.due, zone) : {}),
    priority: PRIORITY_VALUE[input.priority],
    clientRef: input.clientRef,
  };
  const raw = await write(bridge, { method: "POST", path: "/reminders", body });
  if (!isObject(raw) || typeof raw.id !== "string" || !isBridgeId(raw.id) || typeof raw.etag !== "string" || !raw.etag) throw contractError();
  bridge.log.info("bridge: reminder created");
  return { id: toReminderId(raw.id), etag: raw.etag };
}

export async function updateReminder(bridge: BridgeRuntime, id: string, input: AppleReminderUpdateInput): Promise<AppleReminderUpdateResult> {
  const bridgeId = fromReminderId(id);
  // An etag read for a list row (marked) authorises completing or reopening only, never a change of text.
  const listed = input.baseEtag.startsWith(LISTED_ETAG);
  if (listed && Object.keys(input).some((k) => k !== "baseEtag" && k !== "completed")) throw validationError("baseEtag", "Open the reminder again to edit it");
  const body: Record<string, unknown> = { baseEtag: listed ? input.baseEtag.slice(LISTED_ETAG.length) : input.baseEtag };
  if (input.title !== undefined) body.title = input.title;
  if (input.notes !== undefined) body.notes = input.notes ? input.notes : null;
  if (input.due !== undefined) Object.assign(body, dueFields(input.due, await accountZone(bridge)));
  if (input.priority !== undefined) body.priority = PRIORITY_VALUE[input.priority];
  if (input.completed !== undefined) body.completed = input.completed;
  const raw = await write(bridge, { method: "PATCH", path: `/reminders/${encodeURIComponent(bridgeId)}`, body });
  if (!isObject(raw) || typeof raw.etag !== "string" || !raw.etag) throw contractError();
  bridge.log.info("bridge: reminder changed");
  return { etag: raw.etag, advanced: raw.advanced === true };
}

/** The bridge's DELETE takes no version: the etag is checked first, and a subtask is never reported as deleted. */
export async function deleteReminder(bridge: BridgeRuntime, id: string, etag: string): Promise<void> {
  const bridgeId = fromReminderId(id);
  const ctx = await bridge.open();
  const batch = await versions(bridge, ctx, [bridgeId]);
  const current = batch.found.get(bridgeId);
  if (!current || batch.missing.has(bridgeId)) throw appleNotFound("reminder");
  // A listed etag may delete too: deleting does not overwrite text.
  if (current.etag !== (etag.startsWith(LISTED_ETAG) ? etag.slice(LISTED_ETAG.length) : etag)) throw reminderChanged();
  await write(bridge, { method: "DELETE", path: `/reminders/${encodeURIComponent(bridgeId)}` }, ctx);
  bridge.log.info("bridge: reminder deleted");
}
