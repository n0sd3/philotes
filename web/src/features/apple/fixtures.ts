import type { AppleNote, AppleNoteFolder, AppleNoteItem, AppleReminder, AppleReminderList, AppleServiceSync, AppleStatus } from "@philotes/shared";

export const BRIDGE_URL = "http://icloud-bridge:8080";
// Synthetic: 38 visible characters, as the bridge's own token would be.
export const TOKEN = "synthetic-token-0123456789abcdefABCDEF";
export const PASSWORD = "synthetic-apple-password";

const ready: AppleServiceSync = { phase: "ready", lastOkAt: "2027-03-10T10:00:00.000Z", lastError: null, pending: 0, refused: 0 };

export const status = (over: Partial<AppleStatus> = {}): AppleStatus => ({
  state: "alive",
  link: { url: BRIDGE_URL, updatedAt: "2027-03-01T10:00:00.000Z" },
  accountName: "ana@example.com",
  offered: { reminders: true, notes: true, drive: true, photos: true },
  advancedProtection: false,
  sync: { reminders: ready, notes: ready, drive: ready, photos: ready },
  ...over,
});

export const syncOf = (over: Partial<AppleServiceSync>): AppleServiceSync => ({ ...ready, ...over });

export const LIST_ID = "list-home";
export const lists: AppleReminderList[] = [
  { id: LIST_ID, name: "Home", color: "#1e88e5", openCount: 2, smart: false, isDefault: true },
  { id: "list-work", name: "Work", color: null, openCount: 0, smart: false, isDefault: false },
  { id: "smart-1", name: "Soon", color: null, openCount: 1, smart: true, isDefault: false },
];

// base64url of "Reminder/AAA", "Reminder/BBB" and "Reminder/CCC".
export const R1 = "UmVtaW5kZXIvQUFB";
export const R2 = "UmVtaW5kZXIvQkJC";
export const R3 = "UmVtaW5kZXIvQ0ND";

export const reminder = (over: Partial<AppleReminder> = {}): AppleReminder => ({
  id: R1,
  listId: LIST_ID,
  parentId: null,
  title: "Buy bread",
  notes: "Whole grain\nfrom the corner shop",
  dueDate: "2027-03-08",
  dueTime: "09:30",
  overdue: true,
  priority: "high",
  flagged: false,
  completed: false,
  completedAt: null,
  recurring: false,
  hasSubtasks: false,
  etag: "etag-1",
  editable: true,
  ...over,
});

export const FOLDER_NOTES = "DefaultFolder-CloudKit";
export const FOLDER_RECIPES = "folder-recipes";
export const FOLDER_TRASH = "folder-trash";
export const folders: AppleNoteFolder[] = [
  { id: FOLDER_NOTES, name: "Notes", parentId: null, count: 3, isTrash: false },
  { id: FOLDER_RECIPES, name: "Recipes", parentId: null, count: 1, isTrash: false },
  { id: "folder-soups", name: "Soups", parentId: FOLDER_RECIPES, count: 0, isTrash: false },
  { id: FOLDER_TRASH, name: "Recently Deleted", parentId: null, count: 1, isTrash: true },
];

export const NOTE_ID = "11111111-1111-1111-1111-111111111111";
export const noteItem = (over: Partial<AppleNoteItem> = {}): AppleNoteItem => ({
  id: NOTE_ID,
  title: "Pancakes",
  snippet: "Flour, eggs and milk",
  folderId: FOLDER_RECIPES,
  pinned: false,
  locked: false,
  modifiedAt: "2027-03-09T08:00:00.000Z",
  hasAttachments: false,
  ...over,
});

export const note = (over: Partial<AppleNote> = {}): AppleNote => ({
  ...noteItem(),
  createdAt: "2027-03-01T08:00:00.000Z",
  html: "<h1>Pancakes</h1><div>Flour, eggs and milk</div>",
  attachmentCount: 0,
  truncated: false,
  inTrash: false,
  ...over,
});
