import { describe, expect, it } from "vitest";
import { folders, reminder, status, syncOf } from "./fixtures";
import { dueText, folderRows, gateOf, nestRows, newNoteId, newUuid, priorityMarks, reminderChanges, targetFolders, valuesOf } from "./helpers";

describe("gateOf", () => {
  it.each([
    ["not_linked", "not_linked"],
    ["unreachable", "blocked"],
    ["token_refused", "blocked"],
    ["owned_elsewhere", "blocked"],
    ["link_unreadable", "blocked"],
    ["signed_out", "blocked"],
    ["awaiting_code", "blocked"],
    ["alive", "ready"],
  ] as const)("%s shows the %s block", (state, kind) => {
    expect(gateOf(status({ state }), "reminders").kind).toBe(kind);
  });

  it("keeps loading data from a session that needs a sign-in, with a warning", () => {
    expect(gateOf(status({ state: "needs_sign_in" }), "notes")).toEqual({ kind: "ready", warn: "needs_sign_in" });
    expect(gateOf(status({ state: "away" }), "notes")).toEqual({ kind: "ready", warn: "away" });
  });

  it("says a service the account does not offer, and a first copy still running", () => {
    expect(gateOf(status({ offered: { reminders: false, notes: true } }), "reminders").kind).toBe("not_offered");
    expect(gateOf(status({ sync: { reminders: syncOf({ phase: "first_sync", lastOkAt: null }), notes: syncOf({}) } }), "reminders").kind).toBe("first_sync");
    expect(gateOf(status({ sync: { reminders: syncOf({ phase: "first_sync", lastOkAt: null }), notes: syncOf({}) } }), "notes").kind).toBe("ready");
  });
});

describe("nestRows", () => {
  it("puts a subtask under its loaded parent and leaves an orphan alone", () => {
    const parent = reminder({ id: "p", hasSubtasks: true });
    const child = reminder({ id: "c", parentId: "p", etag: null, editable: false });
    const orphan = reminder({ id: "o", parentId: "missing", etag: null, editable: false });
    const rows = nestRows([child, parent, orphan]);
    expect(rows.map((r) => [r.reminder.id, r.depth, r.orphan])).toEqual([
      ["p", 0, false],
      ["c", 1, false],
      ["o", 0, true],
    ]);
  });
});

describe("reminder text and changes", () => {
  it("marks priority and prints the due date with its time", () => {
    expect(["none", "low", "medium", "high"].map((p) => priorityMarks(p as "none"))).toEqual(["", "!", "!!", "!!!"]);
    expect(dueText(reminder(), "en")).toBe("Mar 8, 2027 09:30");
    expect(dueText(reminder({ dueTime: null }), "en")).toBe("Mar 8, 2027");
    expect(dueText(reminder({ dueDate: null, dueTime: null }), "en")).toBeNull();
  });

  const detail = { ...reminder(), subtasks: [] };
  it("sends nothing when nothing changed, and only what changed otherwise", () => {
    expect(reminderChanges(detail, valuesOf(detail, ""))).toBeNull();
    expect(reminderChanges(detail, { ...valuesOf(detail, ""), title: "Buy rolls" })).toEqual({ baseEtag: "etag-1", title: "Buy rolls" });
    expect(reminderChanges(detail, { ...valuesOf(detail, ""), notes: "  " })).toEqual({ baseEtag: "etag-1", notes: null });
    expect(reminderChanges(detail, { ...valuesOf(detail, ""), date: "", time: "" })).toEqual({ baseEtag: "etag-1", due: null });
    expect(reminderChanges(detail, { ...valuesOf(detail, ""), time: "" })).toEqual({ baseEtag: "etag-1", due: { date: "2027-03-08", time: null } });
    expect(reminderChanges(detail, { ...valuesOf(detail, ""), priority: "none" })).toEqual({ baseEtag: "etag-1", priority: "none" });
  });

  it("never edits a reminder without an etag", () => {
    expect(reminderChanges({ ...detail, etag: null }, { ...valuesOf(detail, ""), title: "x" })).toBeNull();
  });
});

describe("folders", () => {
  it("lists children under their parent and Recently Deleted last", () => {
    expect(folderRows(folders).map((r) => [r.folder.name, r.depth])).toEqual([
      ["Notes", 0],
      ["Recipes", 0],
      ["Soups", 1],
      ["Recently Deleted", 0],
    ]);
  });

  it("offers neither Recently Deleted nor the current folder as a target", () => {
    expect(targetFolders(folders, "folder-recipes").map((r) => r.folder.name)).toEqual(["Notes", "Soups"]);
  });

  it("does not lose a folder whose parent is unknown or in a cycle", () => {
    const odd = [
      { id: "a", name: "A", parentId: "b", count: 0, isTrash: false },
      { id: "b", name: "B", parentId: "a", count: 0, isTrash: false },
      { id: "c", name: "C", parentId: "gone", count: 0, isTrash: false },
    ];
    expect(folderRows(odd).map((r) => r.folder.id).sort()).toEqual(["a", "b", "c"]);
  });
});

describe("ids", () => {
  it("makes an RFC uuid, and an upper-case one for a note, also without randomUUID", () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(newUuid()).toMatch(uuid);
    expect(newNoteId()).toMatch(/^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/);
    const original = crypto.randomUUID;
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
    try {
      expect(newUuid()).toMatch(uuid);
    } finally {
      Object.defineProperty(crypto, "randomUUID", { value: original, configurable: true });
    }
  });
});
