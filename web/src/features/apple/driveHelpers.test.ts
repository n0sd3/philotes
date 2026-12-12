import { describe, expect, it } from "vitest";
import { checkUpload, formatBytes, hasUploaded, iconKind, pathOf, rowActions, stemLength } from "./driveHelpers";
import { driveItem, folderItem } from "./driveFixtures";

describe("formatBytes", () => {
  it.each([
    [0, "0 B"],
    [999, "999 B"],
    [1500, "1.5 kB"],
    [50_000_000, "50 MB"],
    [123_456_789_000, "123 GB"],
  ])("%s is %s (decimal, as iCloud shows sizes)", (bytes, text) => {
    expect(formatBytes(bytes, "en")).toBe(text);
  });
});

describe("stemLength", () => {
  it.each([
    ["report.final.pdf", 12],
    ["README", 6],
    [".hidden", 7],
    ["trailing.", 9],
  ])("%s selects %s characters", (name, n) => {
    expect(stemLength(name)).toBe(n);
  });
});

describe("rowActions", () => {
  const names = (specs: ReturnType<typeof rowActions>) => specs.map((s) => s.action);
  it("offers each view its own actions", () => {
    expect(names(rowActions(driveItem(), "browse", true))).toEqual(["download", "rename", "move", "trash"]);
    expect(names(rowActions(folderItem(), "browse", true))).toEqual(["rename", "move", "trash"]);
    expect(names(rowActions(driveItem(), "recents", true))).toEqual(["download"]);
    expect(names(rowActions(driveItem(), "trash", true))).toEqual(["restore"]);
  });
  it("offers nothing outside a live session, and no change on an item without a version", () => {
    expect(rowActions(driveItem(), "browse", false)).toEqual([]);
    expect(names(rowActions(driveItem({ etag: null }), "browse", true))).toEqual(["download"]);
    expect(rowActions(driveItem({ etag: null }), "trash", true)).toEqual([]);
  });
  it("shows Download as unusable for a file over 4 GiB", () => {
    expect(rowActions(driveItem({ size: 5 * 1024 ** 3 }), "browse", true)[0]).toEqual({ action: "download", disabled: "tooLarge" });
  });
});

describe("checkUpload", () => {
  it("refuses before sending: too big, empty, a bad name, a name already there (case ignored)", () => {
    expect(checkUpload({ name: "a.bin", size: 50_000_001 }, [])).toEqual({ ok: false, reason: "tooLarge" });
    expect(checkUpload({ name: "a.bin", size: 0 }, [])).toEqual({ ok: false, reason: "empty" });
    expect(checkUpload({ name: "a:b.bin", size: 5 }, [])).toEqual({ ok: false, reason: "badName" });
    expect(checkUpload({ name: ".hidden", size: 5 }, [])).toEqual({ ok: false, reason: "badName" });
    expect(checkUpload({ name: "Notes.TXT", size: 5 }, ["notes.txt"])).toEqual({ ok: false, reason: "exists" });
  });
  it("accepts the cap itself and sends the name as iCloud takes it (trimmed, composed)", () => {
    expect(checkUpload({ name: "  café.txt ", size: 50_000_000 }, [])).toEqual({ ok: true, name: "café.txt" });
  });
});

describe("small helpers", () => {
  it("recognises an upload that did happen by name and size", () => {
    expect(hasUploaded([driveItem({ name: "a.txt", size: 3 })], "a.txt", 3)).toBe(true);
    expect(hasUploaded([driveItem({ name: "a.txt", size: 4 })], "a.txt", 3)).toBe(false);
  });
  it("labels the root with Philotes' own word", () => {
    expect(pathOf([{ id: "root", name: "bridge word" }, { id: "F", name: "Taxes" }], "iCloud Drive")).toEqual([{ id: "root", name: "iCloud Drive" }, { id: "F", name: "Taxes" }]);
  });
  it("chooses an icon from the extension only", () => {
    expect(iconKind(folderItem())).toBe("folder");
    expect(iconKind(driveItem({ ext: "PDF" }))).toBe("pdf");
    expect(iconKind(driveItem({ ext: "JPG" }))).toBe("image");
    expect(iconKind(driveItem({ ext: null }))).toBe("file");
  });
});
