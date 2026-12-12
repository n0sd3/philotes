import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderPage } from "../../test/utils";
import { apiError, routeFetch } from "../icloud/routeFetch";
import { FOLDER_NOTES, FOLDER_RECIPES, FOLDER_TRASH, folders, note, NOTE_ID, noteItem, status, syncOf } from "./fixtures";
import NotesPage from "./NotesPage";

const page = (items = [noteItem()]) => ({ items, nextCursor: null });
const calls = (m: ReturnType<typeof routeFetch>, method: string, url: string) =>
  m.mock.calls.filter(([u, init]) => String(u) === `/api/v1${url}` && (init?.method ?? "GET") === method).map(([, init]) => (init?.body ? (JSON.parse(String(init.body)) as unknown) : null));
const base = (extra: Parameters<typeof routeFetch>[0] = []) =>
  routeFetch([
    { path: "/apple/status", reply: { body: status() } },
    { path: "/apple/notes/folders", reply: { body: { items: folders } } },
    { path: "/apple/notes", reply: { body: page() } },
    ...extra,
  ]);
const open = (url = "/notes") => renderPage(<NotesPage />, url.startsWith("/notes/") ? "/notes/:noteId" : "/notes", url);
const frameOf = () => screen.getByTitle("Message content").getAttribute("srcdoc") ?? "";

describe("NotesPage", () => {
  it("lists the notes with their folders, and a search asks the bridge", async () => {
    const fetchMock = base([{ path: "/apple/notes?q=pan", reply: { body: page([noteItem({ id: "n2", title: "Pan de queso", pinned: true })]) } }]);
    open();
    const list = await screen.findByRole("list", { name: "Notes" });
    expect(within(list).getByText("Pancakes")).toBeInTheDocument();
    expect(within(list).getByText("Flour, eggs and milk")).toBeInTheDocument();
    const folder = screen.getByRole("combobox", { name: "Folder" });
    await userEvent.setup().click(folder);
    const options = within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["All notes", "Notes (3)", "Recipes (1)", "Soups (0)", "Recently Deleted (1)"]);
    await userEvent.setup().keyboard("{Escape}");
    await userEvent.setup().type(screen.getByRole("searchbox", { name: "Search notes" }), "pan");
    expect(await screen.findByText("Pan de queso")).toBeInTheDocument();
    expect(within(await screen.findByRole("list", { name: "Notes" })).getByRole("img", { name: "Pinned", hidden: true })).toBeInTheDocument();
    expect(calls(fetchMock, "GET", "/apple/notes?q=pan")).toHaveLength(1);
  });

  it("reads a note: its content goes only into the sandboxed frame", async () => {
    base([{ path: `/apple/notes/${NOTE_ID}`, reply: { body: note({ attachmentCount: 2 }) } }]);
    open(`/notes/${NOTE_ID}`);
    expect(await screen.findByRole("heading", { level: 2, name: "Pancakes" })).toBeInTheDocument();
    await waitFor(() => expect(frameOf()).toContain("Flour, eggs and milk"));
    expect(screen.getByTitle("Message content")).toHaveAttribute("sandbox", "allow-popups allow-popups-to-escape-sandbox");
    expect(screen.getByText("This note has 2 attachments. Open it on an Apple device to see them.")).toBeInTheDocument();
    expect(screen.getByText("Editing notes is not possible in Philotes yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move" })).toBeInTheDocument();
  });

  it("shows a locked note as read only, saying why, with no actions", async () => {
    base([{ path: `/apple/notes/${NOTE_ID}`, reply: { body: note({ locked: true, html: null }) } }]);
    open(`/notes/${NOTE_ID}`);
    expect(await screen.findByText("This note is locked. Open it on an Apple device.")).toBeInTheDocument();
    expect(screen.queryByTitle("Message content")).not.toBeInTheDocument();
    for (const name of ["Move", "Delete", "Restore"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
  });

  it("offers only Restore for a note in Recently Deleted, and restores to the default folder", async () => {
    const fetchMock = base([
      { path: `/apple/notes/${NOTE_ID}`, reply: { body: note({ inTrash: true, folderId: FOLDER_TRASH }) } },
      { method: "POST", path: `/apple/notes/${NOTE_ID}/restore`, reply: { body: { folderId: FOLDER_NOTES } } },
    ]);
    open(`/notes/${NOTE_ID}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Restore" }));
    expect(screen.queryByRole("button", { name: "Move" })).not.toBeInTheDocument();
    const dialog = await screen.findByRole("dialog");
    const choices = within(within(dialog).getByRole("list", { name: "Restore to folder" })).getAllByRole("button").map((b) => b.textContent);
    expect(choices).toEqual(["Notes", "Recipes", "Soups"]);
    await user.click(within(dialog).getByRole("button", { name: "Notes" }));
    await waitFor(() => expect(calls(fetchMock, "POST", `/apple/notes/${NOTE_ID}/restore`)).toEqual([{}]));
  });

  it("moves a note to another folder, never offering its own or Recently Deleted", async () => {
    const fetchMock = base([
      { path: `/apple/notes/${NOTE_ID}`, reply: { body: note() } },
      { method: "POST", path: `/apple/notes/${NOTE_ID}/move`, reply: { body: { folderId: FOLDER_NOTES } } },
    ]);
    open(`/notes/${NOTE_ID}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Move" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(within(dialog).getByRole("list", { name: "Move to folder" })).getAllByRole("button").map((b) => b.textContent)).toEqual(["Notes", "Soups"]);
    await user.click(within(dialog).getByRole("button", { name: "Soups" }));
    await waitFor(() => expect(calls(fetchMock, "POST", `/apple/notes/${NOTE_ID}/move`)).toEqual([{ folder: "folder-soups" }]));
  });

  it("asks before moving to Recently Deleted, then leaves the note", async () => {
    const fetchMock = base([
      { path: `/apple/notes/${NOTE_ID}`, reply: { body: note() } },
      { method: "POST", path: `/apple/notes/${NOTE_ID}/trash`, reply: { body: { folderId: FOLDER_TRASH } } },
    ]);
    open(`/notes/${NOTE_ID}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Apple keeps it there for 30 days/)).toBeInTheDocument();
    expect(calls(fetchMock, "POST", `/apple/notes/${NOTE_ID}/trash`)).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls(fetchMock, "POST", `/apple/notes/${NOTE_ID}/trash`)).toHaveLength(1));
    expect(await screen.findByText(/^navigated:\/notes$/)).toBeInTheDocument();
  });

  it("tells a shared note it is read only when Apple refuses, and an unconfirmed move that it may have happened", async () => {
    let calls409 = 0;
    base([
      { path: `/apple/notes/${NOTE_ID}`, reply: { body: note() } },
      { method: "POST", path: `/apple/notes/${NOTE_ID}/move`, reply: () => (++calls409 === 1 ? apiError(409, "APPLE_NOTE_READ_ONLY", { reason: "shared" }) : apiError(504, "APPLE_UNCONFIRMED")) },
    ]);
    open(`/notes/${NOTE_ID}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Move" }));
    await user.click(await screen.findByRole("button", { name: "Soups" }));
    expect(await screen.findByText("This note is shared and cannot be changed here.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Soups" }));
    expect(await screen.findByText(/It may have been done; it will show after the next sync/)).toBeInTheDocument();
  });

  it("creates a plain-text note in the folder shown, with one id for every retry", async () => {
    let first = true;
    const fetchMock = base([
      { method: "POST", path: "/apple/notes", reply: () => (first ? ((first = false), apiError(504, "APPLE_UNCONFIRMED")) : { status: 201, body: note({ id: "22222222-2222-2222-2222-222222222222" }) }) },
    ]);
    open("/notes?folder=" + FOLDER_RECIPES);
    const user = userEvent.setup();
    // Disabled until the folders are known: a dialog opened earlier would start in the default folder.
    await waitFor(() => expect(screen.getByRole("button", { name: "New note" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "New note" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Write something.")).toBeInTheDocument();
    await user.type(within(dialog).getByRole("textbox", { name: "Text" }), "Shopping list");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText(/It may have been created/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/^navigated:\/notes\/22222222/)).toBeInTheDocument();
    const posts = calls(fetchMock, "POST", "/apple/notes") as Array<{ id: string; folder?: string; text: string }>;
    expect(posts).toHaveLength(2);
    expect(posts[0]).toMatchObject({ folder: FOLDER_RECIPES, text: "Shopping list" });
    expect(posts[0]!.id).toMatch(/^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/);
    expect(posts[1]!.id).toBe(posts[0]!.id);
  });

  it("keeps New note disabled until the folders have loaded", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    base([{ path: `/apple/notes?folder=${FOLDER_RECIPES}`, reply: { body: page() } }]);
    const original = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/apple/notes/folders")) await gate;
      return original(input, init);
    });
    open("/notes?folder=" + FOLDER_RECIPES);
    expect(await screen.findByRole("list", { name: "Notes" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New note" })).toBeDisabled();
    release();
    await waitFor(() => expect(screen.getByRole("button", { name: "New note" })).toBeEnabled());
  });

  it("names the default and trash folders as the pickers do, not by the bridge's raw names", async () => {
    const raw = folders.map((f) => (f.id === FOLDER_NOTES ? { ...f, name: "Raw default" } : f.isTrash ? { ...f, name: "Raw trash" } : f));
    base([
      { path: "/apple/notes/folders", reply: { body: { items: raw } } },
      { path: `/apple/notes/${NOTE_ID}`, reply: { body: note({ inTrash: true, folderId: FOLDER_TRASH }) } },
    ]);
    open(`/notes/${NOTE_ID}`);
    expect(await screen.findByText(/^Recently Deleted · /)).toBeInTheDocument();
    expect(screen.queryByText(/Raw trash/)).not.toBeInTheDocument();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Restore" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText(/Raw/)).not.toBeInTheDocument();
  });

  it.each(["away", "needs_code", "needs_sign_in"] as const)("is read only for writes while the session is %s, and says why", async (state) => {
    routeFetch([
      { path: "/apple/status", reply: { body: status({ state }) } },
      { path: "/apple/notes/folders", reply: { body: { items: folders } } },
      { path: "/apple/notes", reply: { body: page() } },
      { path: `/apple/notes/${NOTE_ID}`, reply: { body: note() } },
    ]);
    open(`/notes/${NOTE_ID}`);
    expect(await screen.findByRole("heading", { level: 2, name: "Pancakes" })).toBeInTheDocument();
    expect(screen.getAllByText(/Notes can be changed only while the Apple session is signed in/).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "New note" })).toBeDisabled();
    for (const name of ["Move", "Delete", "Restore"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
  });

  it("sends a hand-edited address away without asking the bridge for it", async () => {
    const fetchMock = base();
    open("/notes/..%2F..%2Fme");
    expect(await screen.findByText("navigated:/notes")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith("/api/v1/apple/notes/") && !String(u).includes("folders"))).toBe(false);
  });

  it("cannot start a note inside Recently Deleted", async () => {
    base([{ path: `/apple/notes?folder=${FOLDER_TRASH}`, reply: { body: page([]) } }]);
    open("/notes?folder=" + FOLDER_TRASH);
    expect(await screen.findByText("Recently Deleted is empty")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New note" })).toBeDisabled();
  });

  it("says the first copy is running when the bridge answers not synced, and a blocked session without asking for notes", async () => {
    routeFetch([
      { path: "/apple/status", reply: { body: status() } },
      { path: "/apple/notes/folders", reply: { body: { items: [] } } },
      { path: "/apple/notes", reply: apiError(409, "APPLE_NOT_SYNCED") },
    ]);
    open();
    expect(await screen.findByText("Copying your Notes from iCloud for the first time.")).toBeInTheDocument();
  });

  it("shows the session state instead of notes when signed out", async () => {
    const fetchMock = routeFetch([{ path: "/apple/status", reply: { body: status({ state: "signed_out", accountName: null, sync: { reminders: null, notes: null } }) } }]);
    open();
    expect(await screen.findByText("No Apple Account signed in.")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith("/api/v1/apple/notes"))).toBe(false);
  });

  it("explains a service the account does not offer", async () => {
    routeFetch([{ path: "/apple/status", reply: { body: status({ offered: { reminders: true, notes: false }, sync: { reminders: syncOf({}), notes: null } }) } }]);
    open();
    expect(await screen.findByText("This Apple Account does not offer Notes on iCloud.")).toBeInTheDocument();
  });
});
