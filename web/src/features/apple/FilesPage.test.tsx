import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderPage } from "../../test/utils";
import { apiError, routeFetch } from "../icloud/routeFetch";
import { driveItem, folderItem, rootFolder } from "./driveFixtures";
import FilesPage from "./FilesPage";
import { status } from "./fixtures";

const ROOT = "/apple/drive/items?parent=root";
const file = driveItem();
const folder = folderItem();
const calls = (m: ReturnType<typeof routeFetch>, method: string, url: string) =>
  m.mock.calls.filter(([u, init]) => String(u) === `/api/v1${url}` && (init?.method ?? "GET") === method).map(([, init]) => (init?.body ? (JSON.parse(String(init.body)) as unknown) : null));
const base = (extra: Parameters<typeof routeFetch>[0] = [], state: Parameters<typeof status>[0] = {}) =>
  routeFetch([
    // The first route that matches answers: a test's own routes go first.
    ...extra,
    { path: "/apple/status", reply: { body: status(state) } },
    { path: ROOT, reply: { body: rootFolder([folder, file]) } },
    { path: "/apple/drive/storage", reply: { body: { usedBytes: 3_000_000_000, totalBytes: 50_000_000_000 } } },
  ]);
const open = (url = "/files") => renderPage(<FilesPage />, "/files", url);
const rowOf = async (name: string) => (await screen.findByText(name)).closest("li") as HTMLElement;

describe("FilesPage: reading", () => {
  it("lists the top of iCloud Drive with Philotes' own label, storage and the actions of each row", async () => {
    base();
    open();
    const list = await screen.findByRole("list", { name: "Files and folders" });
    expect(within(list).getByRole("link", { name: /Taxes/ })).toHaveAttribute("href", "/files?folder=FOLDER-1");
    expect(within(list).getByText(/1\.2 kB/)).toBeInTheDocument();
    expect(screen.getByText("3 GB of 50 GB used")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Folder path" })).toHaveTextContent("iCloud Drive");
    expect(screen.queryByText(/bridge's word/)).not.toBeInTheDocument();
    const folderRow = within(await rowOf("Taxes"));
    expect(folderRow.queryByRole("link", { name: /Download/ })).not.toBeInTheDocument();
    for (const name of ['Rename "Taxes"', 'Move "Taxes"', 'Move "Taxes" to Recently Deleted']) expect(folderRow.getByRole("button", { name })).toBeEnabled();
    const fileRow = within(await rowOf("notes.txt"));
    expect(fileRow.getByRole("link", { name: 'Download "notes.txt"' })).toHaveAttribute("href", "/api/v1/apple/drive/items/FILE-1/download");
    expect(fileRow.getByRole("link", { name: 'Download "notes.txt"' })).toHaveAttribute("download");
  });

  it("shows the breadcrumb of a folder, ending in plain text", async () => {
    base([{ path: "/apple/drive/items?parent=FOLDER-1", reply: { body: rootFolder([], { path: [{ id: "root", name: "x" }, { id: "FOLDER-1", name: "Taxes" }] }) } }]);
    open("/files?folder=FOLDER-1");
    await screen.findByText("This folder is empty");
    const nav = screen.getByRole("navigation", { name: "Folder path" });
    expect(within(nav).getByRole("link", { name: "iCloud Drive" })).toHaveAttribute("href", "/files");
    expect(within(nav).getByText("Taxes")).toHaveAttribute("aria-current", "page");
    expect(await screen.findByText("This folder is empty")).toBeInTheDocument();
  });

  it("shows Recents and Recently Deleted from Apple only when their tab opens", async () => {
    const fetchMock = base([
      { path: "/apple/drive/recents", reply: { body: { items: [driveItem({ id: "R1", name: "recent.pdf", ext: "pdf", openedAt: "2027-03-09T08:00:00.000Z" })], truncated: false } } },
      { path: "/apple/drive/trash", reply: { body: { items: [driveItem({ id: "T1", name: "old.txt", expiresAt: "2027-04-01T08:00:00.000Z" })], truncated: true } } },
    ]);
    open();
    const user = userEvent.setup();
    await screen.findByText("notes.txt");
    expect(calls(fetchMock, "GET", "/apple/drive/recents")).toHaveLength(0);
    await user.click(screen.getByRole("tab", { name: "Recents" }));
    const recents = within(await rowOf("recent.pdf"));
    expect(recents.getByRole("link", { name: 'Download "recent.pdf"' })).toBeInTheDocument();
    expect(recents.queryByRole("button")).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Deleted" }));
    expect(within(await rowOf("old.txt")).getByRole("button", { name: 'Restore "old.txt"' })).toBeInTheDocument();
    expect(screen.getByText(/Deleted for good on/)).toBeInTheDocument();
    expect(screen.getByText("Showing the first 500 items.")).toBeInTheDocument();
  });

  it("offers no change outside a live session, says why, and does not ask for Recents", async () => {
    const fetchMock = base([], { state: "away" });
    open();
    await screen.findByText("notes.txt");
    expect(screen.getByText("Downloads, full-size photos and changes need a live Apple session.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New folder" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Upload" })).toBeDisabled();
    expect(within(await rowOf("notes.txt")).queryByRole("button")).not.toBeInTheDocument();
    expect(within(await rowOf("notes.txt")).queryByRole("link")).not.toBeInTheDocument();
    expect(within(await rowOf("Taxes")).getByRole("link", { name: /Taxes/ })).toBeInTheDocument();
    expect(calls(fetchMock, "GET", "/apple/drive/storage")).toHaveLength(0);
    await userEvent.setup().click(screen.getByRole("tab", { name: "Recents" }));
    expect(await screen.findByText("Recents and Recently Deleted need a live Apple session.")).toBeInTheDocument();
    expect(calls(fetchMock, "GET", "/apple/drive/recents")).toHaveLength(0);
  });

  it("warns that a folder is the bridge's last copy, and disables Download for a file over 4 GiB", async () => {
    base([{ path: ROOT, reply: { body: rootFolder([driveItem({ size: 5 * 1024 ** 3, name: "huge.bin" })], { stale: true }) } }]);
    open();
    expect(await screen.findByText("Apple did not answer; this is the last copy of this folder.")).toBeInTheDocument();
    expect(within(await rowOf("huge.bin")).getByRole("button", { name: "Too large to download here" })).toBeDisabled();
  });

  it("shows a deceptive name without its direction and control characters, and renames from the cleaned name", async () => {
    const fetchMock = base([
      { path: ROOT, reply: { body: rootFolder([driveItem({ id: "EVIL", name: "invoice\u202Etxt.exe\u0007", etag: "e-evil" })]) } },
      { method: "POST", path: "/apple/drive/items/EVIL/rename", reply: { status: 204 } },
    ]);
    open();
    const user = userEvent.setup();
    const row = within(await rowOf("invoicetxt.exe"));
    expect(row.getByRole("link", { name: 'Download "invoicetxt.exe"' })).toBeInTheDocument();
    await user.click(row.getByRole("button", { name: 'Rename "invoicetxt.exe"' }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("textbox", { name: "Name" })).toHaveValue("invoicetxt.exe");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    // Saving the cleaned name unchanged is a real rename: the server still holds the original.
    await waitFor(() => expect(calls(fetchMock, "POST", "/apple/drive/items/EVIL/rename")).toEqual([{ etag: "e-evil", name: "invoicetxt.exe" }]));
  });

  it("does not claim Apple did not answer when the session is not alive (the session alert already says it)", async () => {
    base([{ path: ROOT, reply: { body: rootFolder([file], { stale: true }) } }], { state: "away" });
    open();
    await screen.findByText("notes.txt");
    expect(screen.queryByText("Apple did not answer; this is the last copy of this folder.")).not.toBeInTheDocument();
  });

  it("opens New folder without the error of the write that failed before", async () => {
    const t1 = driveItem({ id: "T1", name: "old.txt", etag: "e-t1", expiresAt: "2027-04-01T08:00:00.000Z" });
    base([
      { path: "/apple/drive/trash", reply: { body: { items: [t1], truncated: false } } },
      { method: "POST", path: "/apple/drive/trash/T1/restore", reply: apiError(409, "APPLE_DRIVE_NAME_TAKEN") },
    ]);
    open("/files?view=trash");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: 'Restore "old.txt"' }));
    await screen.findByText(/There is already an item named old\.txt/);
    await user.click(screen.getByRole("tab", { name: "iCloud Drive" }));
    await user.click(await screen.findByRole("button", { name: "New folder" }));
    const field = within(await screen.findByRole("dialog")).getByRole("textbox", { name: "Name" });
    expect(field).not.toHaveAttribute("aria-invalid", "true");
  });

  it("shows an error with Retry for a failed list, never an empty list", async () => {
    let fail = true;
    const fetchMock = base([{ path: ROOT, reply: () => (fail ? apiError(502, "APPLE_BRIDGE_UNREACHABLE") : { body: rootFolder([file]) }) }]);
    open();
    expect(await screen.findByText("The iCloud bridge does not answer.")).toBeInTheDocument();
    expect(screen.queryByText("This folder is empty")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New folder" })).toBeDisabled();
    fail = false;
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("notes.txt")).toBeInTheDocument();
    expect(calls(fetchMock, "GET", ROOT).length).toBeGreaterThanOrEqual(2);
  });
});

describe("FilesPage: writes", () => {
  it("creates a folder in the open folder, and keeps the form open with the field in error when the name is taken", async () => {
    let first = true;
    const fetchMock = base([{ method: "POST", path: "/apple/drive/folders", reply: () => (first ? ((first = false), apiError(409, "APPLE_DRIVE_NAME_TAKEN")) : { status: 201, body: folderItem({ id: "F2", name: "Receipts" }) }) }]);
    open();
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getByRole("button", { name: "New folder" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "New folder" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(within(dialog).getByText(/Use 1 to 255 characters/)).toBeInTheDocument();
    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Receipts");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(await within(dialog).findByText("There is already an item named Receipts here. Nothing was changed.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(await screen.findByText("Folder created")).toBeInTheDocument();
    expect(calls(fetchMock, "POST", "/apple/drive/folders")).toEqual([{ parent: "root", name: "Receipts" }, { parent: "root", name: "Receipts" }]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("renames with the version the listing showed, and closes the form and rereads after a conflict", async () => {
    const fetchMock = base([{ method: "POST", path: "/apple/drive/items/FILE-1/rename", reply: apiError(409, "APPLE_DRIVE_CHANGED") }]);
    open();
    const user = userEvent.setup();
    await user.click(within(await rowOf("notes.txt")).getByRole("button", { name: 'Rename "notes.txt"' }));
    const dialog = await screen.findByRole("dialog");
    const field = within(dialog).getByRole("textbox", { name: "Name" });
    expect(field).toHaveValue("notes.txt");
    await user.clear(field);
    await user.type(field, "ideas.txt");
    const before = calls(fetchMock, "GET", ROOT).length;
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    expect(await screen.findByText("This item changed on another device. Check it and try again.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(calls(fetchMock, "POST", "/apple/drive/items/FILE-1/rename")).toEqual([{ etag: "etag-file-1", name: "ideas.txt" }]);
    await waitFor(() => expect(calls(fetchMock, "GET", ROOT).length).toBeGreaterThan(before));
  });

  it("asks before moving to Recently Deleted, saying where it goes and that a folder takes its contents", async () => {
    const fetchMock = base([{ method: "POST", path: "/apple/drive/items/FOLDER-1/trash", reply: { status: 204 } }]);
    open();
    const user = userEvent.setup();
    await user.click(within(await rowOf("Taxes")).getByRole("button", { name: 'Move "Taxes" to Recently Deleted' }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Move Taxes to Recently Deleted\? It stays there for 30 days, then Apple deletes it\. Everything inside it goes too\./)).toBeInTheDocument();
    expect(calls(fetchMock, "POST", "/apple/drive/items/FOLDER-1/trash")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Move to Recently Deleted" }));
    expect(await screen.findByText("Moved to Recently Deleted")).toBeInTheDocument();
    expect(calls(fetchMock, "POST", "/apple/drive/items/FOLDER-1/trash")).toEqual([{ etag: "etag-folder-1" }]);
  });

  it("tells an unconfirmed write that it may have happened, and closes the form", async () => {
    base([{ method: "POST", path: "/apple/drive/items/FILE-1/trash", reply: apiError(504, "APPLE_UNCONFIRMED") }]);
    open();
    const user = userEvent.setup();
    await user.click(within(await rowOf("notes.txt")).getByRole("button", { name: 'Move "notes.txt" to Recently Deleted' }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Move to Recently Deleted" }));
    expect(await screen.findByText(/It may have happened: check the folder before trying again/)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("moves an item to a folder whose listing has loaded, never before", async () => {
    const fetchMock = base([
      { path: "/apple/drive/items?parent=FOLDER-1", reply: { body: rootFolder([folderItem({ id: "F3", name: "2026" })], { path: [{ id: "root", name: "x" }, { id: "FOLDER-1", name: "Taxes" }] }) } },
      { method: "POST", path: "/apple/drive/items/FILE-1/move", reply: { status: 204 } },
    ]);
    open();
    const user = userEvent.setup();
    await user.click(within(await rowOf("notes.txt")).getByRole("button", { name: 'Move "notes.txt"' }));
    const dialog = await screen.findByRole("dialog");
    // The folder it is already in cannot be the destination.
    expect(within(dialog).getByRole("button", { name: "Move here" })).toBeDisabled();
    await user.click(await within(dialog).findByRole("button", { name: "Taxes" }));
    await within(dialog).findByRole("button", { name: "2026" });
    expect(within(dialog).getByRole("button", { name: "Move here" })).toBeEnabled();
    await user.click(within(dialog).getByRole("button", { name: "Move here" }));
    expect(await screen.findByText("Moved")).toBeInTheDocument();
    expect(calls(fetchMock, "POST", "/apple/drive/items/FILE-1/move")).toEqual([{ etag: "etag-file-1", destination: "FOLDER-1" }]);
  });

  it("restores at once, one action at a time per row", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const t1 = driveItem({ id: "T1", name: "old.txt", etag: "e-t1", expiresAt: "2027-04-01T08:00:00.000Z" });
    const t2 = driveItem({ id: "T2", name: "older.txt", etag: "e-t2", expiresAt: "2027-04-02T08:00:00.000Z" });
    const fetchMock = base([{ path: "/apple/drive/trash", reply: { body: { items: [t1, t2], truncated: false } } }]);
    const real = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => (String(input).endsWith("/T1/restore") ? (await gate, new Response(null, { status: 204 })) : real(input, init)));
    open("/files?view=trash");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: 'Restore "old.txt"' }));
    await waitFor(() => expect(screen.getByRole("button", { name: 'Restore "old.txt"' })).toBeDisabled());
    expect(screen.getByRole("button", { name: 'Restore "older.txt"' })).toBeEnabled();
    release();
    expect(await screen.findByText("Restored")).toBeInTheDocument();
    expect(calls(fetchMock, "POST", "/apple/drive/trash/T1/restore")).toEqual([{ etag: "e-t1" }]);
  });
});

class FakeXhr {
  static last: FakeXhr | null = null;
  upload: { onprogress: ((e: unknown) => void) | null; onload: (() => void) | null } = { onprogress: null, onload: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  status = 0;
  statusText = "";
  responseText = "";
  headers: Record<string, string> = {};
  method = "";
  url = "";
  body: unknown;
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(key: string, value: string) {
    this.headers[key.toLowerCase()] = value;
  }
  send(body: unknown) {
    this.body = body;
    FakeXhr.last = this;
  }
  abort() {
    this.onabort?.();
  }
  answer(status: number, body: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.onload?.();
  }
}

describe("FilesPage: upload", () => {
  afterEach(() => {
    FakeXhr.last = null;
  });
  const choose = async (files: File[]) => {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getByRole("button", { name: "Upload" })).toBeEnabled());
    await user.upload(screen.getByLabelText("Upload", { selector: "input" }), files);
  };

  it("sends the raw file with its encoded name, shows progress, then 'Saving to iCloud…' with no Cancel", async () => {
    const fetchMock = base();
    open();
    const picked = new File(["hello"], "relatório.pdf", { type: "application/pdf" });
    await choose([picked]);
    const xhr = FakeXhr.last!;
    expect(xhr.method).toBe("POST");
    expect(xhr.url).toBe("/api/v1/apple/drive/upload?parent=root");
    expect(xhr.headers).toMatchObject({ "content-type": "application/octet-stream", "x-philotes-request": "1", "x-philotes-file-name": encodeURIComponent("relatório.pdf") });
    expect(xhr.body).toBe(picked);
    act(() => xhr.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 }));
    expect(screen.getByRole("progressbar", { name: "Sending relatório.pdf" })).toHaveAttribute("aria-valuenow", "50");
    expect(screen.getByRole("button", { name: "Cancel relatório.pdf" })).toBeInTheDocument();
    act(() => xhr.upload.onload?.());
    expect(screen.getAllByText("Saving to iCloud…").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Cancel relatório.pdf" })).not.toBeInTheDocument();
    act(() => xhr.answer(201, driveItem({ id: "N", name: "relatório.pdf" })));
    expect(await screen.findByText("Uploaded")).toBeInTheDocument();
    await waitFor(() => expect(calls(fetchMock, "GET", ROOT).length).toBeGreaterThanOrEqual(2));
  });

  it("cancels while bytes are going out", async () => {
    base();
    open();
    await choose([new File(["hello"], "a.txt")]);
    await userEvent.setup().click(screen.getByRole("button", { name: "Cancel a.txt" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Uploads" })).not.toBeInTheDocument());
  });

  it("refuses a file that is too big, empty, or already there, without sending a byte", async () => {
    base();
    open();
    const big = new File(["x"], "big.bin");
    Object.defineProperty(big, "size", { value: 50_000_001 });
    await choose([big, new File([], "empty.txt"), new File(["x"], "NOTES.txt")]);
    expect(await screen.findByText("Files over 50 MB cannot be uploaded here.")).toBeInTheDocument();
    expect(screen.getByText("Empty files cannot be uploaded.")).toBeInTheDocument();
    expect(screen.getByText("There is already an item named NOTES.txt here. Nothing was changed.")).toBeInTheDocument();
    expect(FakeXhr.last).toBeNull();
  });

  it("rereads the folder after an unconfirmed upload and says it worked when the file is there", async () => {
    const landed = driveItem({ id: "N", name: "a.txt", size: 5 });
    let listing = [folder, file];
    base([{ path: ROOT, reply: () => ({ body: rootFolder(listing) }) }]);
    open();
    await choose([new File(["hello"], "a.txt")]);
    const xhr = FakeXhr.last!;
    act(() => xhr.upload.onload?.());
    listing = [folder, file, landed];
    act(() => xhr.answer(504, { error: { code: "APPLE_UNCONFIRMED", message: "x" } }));
    expect(await screen.findByText("Uploaded")).toBeInTheDocument();
  });

  it("keeps the warning when the unconfirmed file is not in the folder", async () => {
    base();
    open();
    await choose([new File(["hello"], "a.txt")]);
    const xhr = FakeXhr.last!;
    act(() => xhr.upload.onload?.());
    act(() => xhr.answer(504, { error: { code: "APPLE_UNCONFIRMED", message: "x" } }));
    expect(await screen.findByText("Apple did not confirm this upload. Check the folder before sending it again.")).toBeInTheDocument();
  });

  it("accepts the name of a file that finished uploading and has since left the folder", async () => {
    base();
    open();
    await choose([new File(["hello"], "a.txt")]);
    const xhr = FakeXhr.last!;
    act(() => xhr.upload.onload?.());
    act(() => xhr.answer(201, driveItem({ id: "N", name: "a.txt", size: 5 })));
    await screen.findByText("Uploaded");
    FakeXhr.last = null;
    await choose([new File(["hello"], "a.txt")]);
    expect(screen.queryByText(/There is already an item named a\.txt/)).not.toBeInTheDocument();
    expect(FakeXhr.last).not.toBeNull();
  });

  it("aborts the upload still sending when the page is left", async () => {
    base();
    const { router } = open();
    await choose([new File(["hello"], "a.txt")]);
    const abort = vi.spyOn(FakeXhr.last!, "abort");
    await act(() => router.navigate("/elsewhere"));
    expect(abort).toHaveBeenCalledTimes(1);
  });

  it("offers no upload outside a live session or in Recents", async () => {
    base([], { state: "needs_sign_in" });
    open();
    await screen.findByText("notes.txt");
    expect(screen.getByRole("button", { name: "Upload" })).toBeDisabled();
    fireEvent.click(screen.getByRole("tab", { name: "Recents" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Upload" })).not.toBeInTheDocument());
  });
});
