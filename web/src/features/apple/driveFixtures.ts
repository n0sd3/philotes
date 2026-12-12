import type { AppleDriveFolder, AppleDriveItem, ApplePhoto, ApplePhotoCounts } from "@philotes/shared";

// Synthetic ids, names and sizes only.
export const driveItem = (over: Partial<AppleDriveItem> = {}): AppleDriveItem => ({
  id: "FILE-1",
  name: "notes.txt",
  kind: "file",
  size: 1200,
  modifiedAt: "2027-03-09T08:00:00.000Z",
  ext: "txt",
  etag: "etag-file-1",
  openedAt: null,
  expiresAt: null,
  ...over,
});

export const folderItem = (over: Partial<AppleDriveItem> = {}): AppleDriveItem => driveItem({ id: "FOLDER-1", name: "Taxes", kind: "folder", size: null, ext: null, etag: "etag-folder-1", ...over });

export const rootFolder = (items: AppleDriveItem[], over: Partial<AppleDriveFolder> = {}): AppleDriveFolder => ({
  path: [{ id: "root", name: "Drive (the bridge's word)" }],
  items,
  stale: false,
  truncated: false,
  ...over,
});

export const photo = (over: Partial<ApplePhoto> = {}): ApplePhoto => ({ id: "PH-1", takenAt: "2027-03-10T12:00:00.000Z", kind: "photo", width: 400, height: 300, durationMs: null, favorite: false, ...over });

export const photoCounts = (over: Partial<ApplePhotoCounts> = {}): ApplePhotoCounts => ({
  all: 4,
  favorites: 1,
  videos: 1,
  screenshots: 0,
  albums: [{ id: "ALB-1", name: "Trip", count: 2 }],
  ...over,
});
