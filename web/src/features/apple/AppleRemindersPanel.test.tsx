import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderPage } from "../../test/utils";
import RemindersPage from "../dates/RemindersPage";
import { apiError, routeFetch } from "../icloud/routeFetch";
import { BRIDGE_URL, LIST_ID, lists, R1, R2, reminder, status, syncOf } from "./fixtures";

const PAGE = "/apple/reminders?view=all";
const link = { link: { url: BRIDGE_URL, updatedAt: "2027-03-01T10:00:00.000Z" } };
const detail = (over = {}) => ({ ...reminder(), subtasks: [], ...over });
const calls = (m: ReturnType<typeof routeFetch>, method: string, url: string) =>
  m.mock.calls.filter(([u, init]) => String(u) === `/api/v1${url}` && (init?.method ?? "GET") === method).map(([, init]) => (init?.body ? (JSON.parse(String(init.body)) as unknown) : null));

const base = (extra: Parameters<typeof routeFetch>[0] = []) =>
  routeFetch([
    { path: "/apple/bridge", reply: { body: link } },
    { path: "/apple/status", reply: { body: status() } },
    { path: "/apple/reminders/lists", reply: { body: { items: lists } } },
    ...extra,
  ]);
const open = () => renderPage(<RemindersPage />, "/reminders", "/reminders?source=apple");

describe("Apple reminders source", () => {
  it("offers the source tabs only when a bridge is linked", async () => {
    routeFetch([
      { path: "/apple/bridge", reply: { body: { link: null } } },
      { path: "/reminders?status=open&limit=200&offset=0", reply: { body: { items: [], total: 0 } } },
    ]);
    renderPage(<RemindersPage />, "/reminders", "/reminders?source=apple");
    expect(await screen.findByText("No open reminders")).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Apple Reminders" })).not.toBeInTheDocument();
  });

  it("shows Apple's reminders apart from Philotes' own, with due date, priority, notes and subtasks nested", async () => {
    base([
      {
        path: PAGE,
        reply: {
          body: {
            items: [
              reminder({ hasSubtasks: true }),
              reminder({ id: R2, title: "Rye", parentId: R1, etag: null, editable: false, overdue: false, dueDate: null, dueTime: null, priority: "none", notes: "" }),
            ],
            nextCursor: null,
          },
        },
      },
    ]);
    open();
    const list = await screen.findByRole("list", { name: "Apple Reminders" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Buy bread");
    expect(rows[0]).toHaveTextContent("Overdue");
    expect(rows[0]).toHaveTextContent("Mar 8, 2027 09:30");
    expect(within(rows[0]!).getByRole("img", { name: "High priority" })).toHaveTextContent("!!!");
    expect(rows[0]).toHaveTextContent("Whole grain");
    expect(rows[0]).toHaveTextContent("Home");
    expect(rows[1]).toHaveTextContent("Rye");
    expect(rows[1]).toHaveTextContent("Subtask");
    expect(within(rows[1]!).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Reminders" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Apple Reminders" })).toHaveAttribute("aria-selected", "true");
  });

  it("completes at once, can undo it, and sends the version it saw", async () => {
    let completed = false;
    const fetchMock = base([
      { path: PAGE, reply: () => ({ body: { items: [reminder({ completed })], nextCursor: null } }) },
      { method: "PATCH", path: `/apple/reminders/${R1}`, reply: () => ((completed = !completed), { body: { etag: "etag-2", advanced: false } }) },
    ]);
    open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: 'Complete "Buy bread"' }));
    expect(await screen.findByRole("button", { name: 'Reopen "Buy bread"' })).toBeInTheDocument();
    expect(calls(fetchMock, "PATCH", `/apple/reminders/${R1}`)).toEqual([{ baseEtag: "etag-1", completed: true }]);
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(calls(fetchMock, "PATCH", `/apple/reminders/${R1}`)).toEqual([{ baseEtag: "etag-1", completed: true }, { baseEtag: "etag-2", completed: false }]));
  });

  it("says a repeating reminder moved to its next date instead of offering to undo", async () => {
    base([
      { path: PAGE, reply: { body: { items: [reminder({ recurring: true })], nextCursor: null } } },
      { method: "PATCH", path: `/apple/reminders/${R1}`, reply: { body: { etag: "etag-2", advanced: true } } },
    ]);
    open();
    await userEvent.setup().click(await screen.findByRole("button", { name: 'Complete "Buy bread"' }));
    expect(await screen.findByText("Repeating reminder moved to its next date.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("creates in the default list with one clientRef, and a repeated save is the same request", async () => {
    let first = true;
    const fetchMock = base([
      { path: PAGE, reply: { body: { items: [], nextCursor: null } } },
      { method: "POST", path: "/apple/reminders", reply: () => (first ? ((first = false), apiError(504, "APPLE_UNCONFIRMED")) : { status: 201, body: { id: R1, etag: "etag-1" } }) },
    ]);
    open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "New reminder" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Enter a title.")).toBeInTheDocument();
    await user.type(within(dialog).getByRole("textbox", { name: /^Title/ }), "Call Ana");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("It may have been saved. Saving again is safe.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const posts = calls(fetchMock, "POST", "/apple/reminders") as Array<Record<string, unknown>>;
    expect(posts).toHaveLength(2);
    expect(posts[0]).toMatchObject({ listId: LIST_ID, title: "Call Ana", priority: "none" });
    expect(posts[0]!.clientRef).toMatch(/^[0-9a-f-]{36}$/);
    expect(posts[1]!.clientRef).toBe(posts[0]!.clientRef);
  });

  it("edits only what changed, and a conflict rereads the reminder and tells him", async () => {
    let reads = 0;
    const fetchMock = base([
      { path: PAGE, reply: { body: { items: [reminder()], nextCursor: null } } },
      { path: `/apple/reminders/${R1}`, reply: () => ({ body: ++reads === 1 ? detail() : detail({ title: "Buy rolls", etag: "etag-9" }) }) },
      { method: "PATCH", path: `/apple/reminders/${R1}`, reply: apiError(409, "APPLE_REMINDER_CHANGED") },
    ]);
    open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: 'Edit "Buy bread"' }));
    const dialog = await screen.findByRole("dialog");
    const title = await within(dialog).findByRole("textbox", { name: /^Title/ });
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    // Nothing changed: it closes without sending.
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls(fetchMock, "PATCH", `/apple/reminders/${R1}`)).toHaveLength(0);

    reads = 0;
    await user.click(await screen.findByRole("button", { name: 'Edit "Buy bread"' }));
    const again = await screen.findByRole("dialog");
    const field = await within(again).findByRole("textbox", { name: /^Title/ });
    expect(title).not.toBe(field);
    await user.clear(field);
    await user.type(field, "Buy bagels");
    await user.click(within(again).getByRole("button", { name: "Save" }));
    // The form is mounted again on what the bridge has now.
    expect(await screen.findByText("This reminder changed on another device. Check it and save again.")).toBeInTheDocument();
    expect(calls(fetchMock, "PATCH", `/apple/reminders/${R1}`)).toEqual([{ baseEtag: "etag-1", title: "Buy bagels" }]);
    await waitFor(() => expect(within(screen.getByRole("dialog")).getByRole("textbox", { name: /^Title/ })).toHaveValue("Buy rolls"));
  });

  it("asks before deleting, saying it goes to Recently Deleted, and sends the etag", async () => {
    const fetchMock = base([
      { path: PAGE, reply: { body: { items: [reminder({ hasSubtasks: true })], nextCursor: null } } },
      { method: "DELETE", path: `/apple/reminders/${R1}?etag=etag-1`, reply: { status: 204, body: null } },
    ]);
    open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: 'Delete "Buy bread"' }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Recently Deleted on your Apple devices/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Its subtasks go with it/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls(fetchMock, "DELETE", `/apple/reminders/${R1}?etag=etag-1`)).toHaveLength(1));
  });

  it("says the first copy is still running instead of asking for reminders", async () => {
    const fetchMock = routeFetch([
      { path: "/apple/bridge", reply: { body: link } },
      { path: "/apple/status", reply: { body: status({ sync: { reminders: syncOf({ phase: "first_sync", lastOkAt: null }), notes: syncOf({}) } }) } },
    ]);
    open();
    expect(await screen.findByText("Copying your Reminders from iCloud for the first time.")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith("/api/v1/apple/reminders"))).toBe(false);
  });

  it("warns that changes wait when the session expired, and still shows the last copy", async () => {
    base([{ path: PAGE, reply: { body: { items: [reminder()], nextCursor: null } } }]);
    routeFetch([
      { path: "/apple/bridge", reply: { body: link } },
      { path: "/apple/status", reply: { body: status({ state: "needs_sign_in" }) } },
      { path: "/apple/reminders/lists", reply: { body: { items: lists } } },
      { path: PAGE, reply: { body: { items: [reminder()], nextCursor: null } } },
    ]);
    open();
    expect(await screen.findByText(/session expired.*Changes wait until you sign in again/)).toBeInTheDocument();
    expect(await screen.findByText("Buy bread")).toBeInTheDocument();
    // The bridge queues reminder writes in this state (contract), so the row keeps its actions.
    expect(screen.getByRole("button", { name: 'Edit "Buy bread"' })).toBeEnabled();
    expect(screen.getByRole("button", { name: 'Delete "Buy bread"' })).toBeEnabled();
  });

  it("shows an empty circle for an open reminder and a checked one for a completed reminder, keeping the names", async () => {
    base([{ path: PAGE, reply: { body: { items: [reminder(), reminder({ id: R2, title: "Rye", completed: true })], nextCursor: null } } }]);
    open();
    const open1 = await screen.findByRole("button", { name: 'Complete "Buy bread"' });
    expect(within(open1).getByTestId("RadioButtonUncheckedIcon")).toBeInTheDocument();
    const done = screen.getByRole("button", { name: 'Reopen "Rye"' });
    expect(within(done).getByTestId("CheckCircleIcon")).toBeInTheDocument();
  });

  it("lets one completion at a time run, so Undo cannot be taken by another row's answer", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const fetchMock = base([
      { path: PAGE, reply: { body: { items: [reminder(), reminder({ id: R2, title: "Rye", etag: "etag-r2" })], nextCursor: null } } },
      { method: "PATCH", path: `/apple/reminders/${R1}`, reply: { body: { etag: "etag-2", advanced: false } } },
    ]);
    const original = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PATCH") await gate;
      return original(input, init);
    });
    open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: 'Complete "Buy bread"' }));
    await waitFor(() => expect(screen.getByRole("button", { name: 'Complete "Rye"' })).toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: 'Complete "Rye"' }));
    release();
    await screen.findByRole("button", { name: "Undo" });
    expect(calls(fetchMock, "PATCH", `/apple/reminders/${R2}`)).toHaveLength(0);
  });

  it("does not show an empty Reminders page when the lists could not be read", async () => {
    routeFetch([
      { path: "/apple/bridge", reply: { body: link } },
      { path: "/apple/status", reply: { body: status() } },
      { path: "/apple/reminders/lists", reply: apiError(502, "APPLE_BRIDGE_ERROR") },
      { path: PAGE, reply: { body: { items: [reminder()], nextCursor: null } } },
    ]);
    open();
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Show" })).not.toBeInTheDocument();
  });

  it("offers no editable form for a reminder whose etag went missing", async () => {
    base([
      { path: PAGE, reply: { body: { items: [reminder()], nextCursor: null } } },
      { path: `/apple/reminders/${R1}`, reply: { body: detail({ etag: null, editable: false }) } },
    ]);
    open();
    await userEvent.setup().click(await screen.findByRole("button", { name: 'Edit "Buy bread"' }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/can no longer be edited here/)).toBeInTheDocument();
    expect(within(dialog).queryByRole("textbox", { name: /^Title/ })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("does not leave the stale form usable when the reread after a conflict fails", async () => {
    let reads = 0;
    base([
      { path: PAGE, reply: { body: { items: [reminder()], nextCursor: null } } },
      { path: `/apple/reminders/${R1}`, reply: () => (++reads === 1 ? { body: detail() } : apiError(502, "APPLE_BRIDGE_ERROR")) },
      { method: "PATCH", path: `/apple/reminders/${R1}`, reply: apiError(409, "APPLE_REMINDER_CHANGED") },
    ]);
    open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: 'Edit "Buy bread"' }));
    const dialog = await screen.findByRole("dialog");
    const field = await within(dialog).findByRole("textbox", { name: /^Title/ });
    await user.clear(field);
    await user.type(field, "Buy bagels");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(screen.getByRole("dialog")).findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(within(screen.getByRole("dialog")).queryByRole("textbox", { name: /^Title/ })).not.toBeInTheDocument();
  });

  it("shows a blocked bridge as a state with a way to the connections page, and makes no data call", async () => {
    const fetchMock = routeFetch([
      { path: "/apple/bridge", reply: { body: link } },
      { path: "/apple/status", reply: { body: status({ state: "unreachable", accountName: null }) } },
    ]);
    open();
    expect(await screen.findByText(/does not answer at http:\/\/icloud-bridge:8080/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open connections" })).toHaveAttribute("href", "/connections#apple");
    expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith("/api/v1/apple/reminders"))).toBe(false);
  });
});
