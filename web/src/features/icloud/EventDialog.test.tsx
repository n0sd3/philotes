import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderPage } from "../../test/utils";
import { CALENDARS, DENTIST, event, series, SHARED_ID, WORK_ID } from "./fixtures";
import { EventDialog, type EventTarget } from "./EventDialog";
import { apiError, routeFetch } from "./routeFetch";

const seriesPath = `/icloud/calendars/${WORK_ID}/events/${DENTIST}`;
const open: EventTarget = { kind: "open", event: event() };

function renderDialog(target: EventTarget, props: { onClose?: () => void; onGone?: () => void } = {}) {
  return renderPage(<EventDialog target={target} calendars={CALENDARS} today="2027-02-10" onClose={props.onClose ?? (() => {})} onGone={props.onGone ?? (() => {})} />);
}
const bodyOf = (fetchMock: ReturnType<typeof routeFetch>, method: string) => JSON.parse(String(fetchMock.mock.calls.find(([, init]) => init?.method === method)![1]!.body));

describe("EventDialog: a new event", () => {
  it("needs a title, then creates the event in the default calendar with one uid for every retry", async () => {
    const fetchMock = routeFetch([{ method: "POST", path: `/icloud/calendars/${WORK_ID}/events`, reply: { status: 201, body: { calendarId: WORK_ID, resource: "x", etag: '"e"' } } }]);
    const onClose = vi.fn();
    renderDialog({ kind: "create" }, { onClose });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Enter a title.")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);

    await user.type(screen.getByRole("textbox", { name: /Title/ }), "Lunch");
    await user.type(screen.getByRole("textbox", { name: "Place" }), "Cafe");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(bodyOf(fetchMock, "POST")).toMatchObject({ title: "Lunch", location: "Cafe", notes: null, allDay: false, start: "2027-02-10T09:00", end: "2027-02-10T10:00", repeat: null });
    expect(bodyOf(fetchMock, "POST").uid).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("hides the clock times for an all-day event and sends the end day as exclusive", async () => {
    const fetchMock = routeFetch([{ method: "POST", path: `/icloud/calendars/${WORK_ID}/events`, reply: { status: 201, body: { calendarId: WORK_ID, resource: "x", etag: null } } }]);
    renderDialog({ kind: "create" });
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: /Title/ }), "Holiday");
    await user.click(screen.getByRole("switch", { name: "All day" }));
    expect(screen.queryByLabelText("Start time")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("End time")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    expect(bodyOf(fetchMock, "POST")).toMatchObject({ allDay: true, startDate: "2027-02-10", endDate: "2027-02-11" });
  });

  it("refuses an end before the start and offers only writable calendars", async () => {
    const fetchMock = routeFetch([]);
    renderDialog({ kind: "create" });
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: /Title/ }), "Late");
    const end = screen.getByLabelText("End time");
    await user.clear(end);
    await user.type(end, "08:00");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("The end must not be before the start.")).toBeInTheDocument();
    expect(fetchMock.mock.calls.length).toBe(0);
    await user.click(screen.getByRole("combobox", { name: "Calendar" }));
    const names = screen.getAllByRole("option").map((o) => o.textContent);
    expect(names).toEqual(["Work", "Home"]);
    expect(names).not.toContain("Family (shared)");
  });

  it("sends a weekly repetition with the chosen weekdays and an end date", async () => {
    const fetchMock = routeFetch([{ method: "POST", path: `/icloud/calendars/${WORK_ID}/events`, reply: { status: 201, body: { calendarId: WORK_ID, resource: "x", etag: null } } }]);
    renderDialog({ kind: "create" });
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: /Title/ }), "Class");
    await user.click(screen.getByRole("combobox", { name: "Repeat" }));
    await user.click(screen.getByRole("option", { name: "Every week" }));
    // The start day (a Wednesday) is already chosen; Monday is added.
    expect(screen.getByRole("button", { name: "Wednesday" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Monday" }));
    await user.click(screen.getByRole("combobox", { name: "Ends" }));
    await user.click(screen.getByRole("option", { name: "After a number of times" }));
    await user.clear(screen.getByLabelText("Times"));
    await user.type(screen.getByLabelText("Times"), "4");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    expect(bodyOf(fetchMock, "POST").repeat).toEqual({ frequency: "weekly", weekdays: ["MO", "WE"], ends: { type: "count", count: 4 } });
  });

  it("sends the same uid again when a timed-out create is retried", async () => {
    let posts = 0;
    const fetchMock = routeFetch([
      { method: "POST", path: `/icloud/calendars/${WORK_ID}/events`, reply: () => (++posts === 1 ? apiError(504, "ICLOUD_TIMEOUT") : { status: 201, body: { calendarId: WORK_ID, resource: "x", etag: null } }) },
    ]);
    renderDialog({ kind: "create" });
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: /Title/ }), "Lunch");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/It may have been created/);
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(posts).toBe(2));
    const uids = fetchMock.mock.calls.filter(([, init]) => init?.method === "POST").map(([, init]) => JSON.parse(String(init!.body)).uid);
    expect(uids[0]).toBe(uids[1]);
  });

  it("shows the weekday of the start date as chosen for a weekly repetition, and follows it until the owner picks days", async () => {
    const fetchMock = routeFetch([{ method: "POST", path: `/icloud/calendars/${WORK_ID}/events`, reply: { status: 201, body: { calendarId: WORK_ID, resource: "x", etag: null } } }]);
    renderDialog({ kind: "create" });
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: /Title/ }), "Class");
    await user.click(screen.getByRole("combobox", { name: "Repeat" }));
    await user.click(screen.getByRole("option", { name: "Every week" }));
    expect(screen.getByRole("button", { name: "Wednesday" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2027-02-11" } });
    expect(screen.getByRole("button", { name: "Thursday" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Wednesday" })).toHaveAttribute("aria-pressed", "false");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    expect(bodyOf(fetchMock, "POST").repeat).toMatchObject({ frequency: "weekly", weekdays: ["TH"] });
  });

  it("turns a timed event that ends at midnight into an all-day event that stops the day before", async () => {
    const fetchMock = routeFetch([{ method: "POST", path: `/icloud/calendars/${WORK_ID}/events`, reply: { status: 201, body: { calendarId: WORK_ID, resource: "x", etag: null } } }]);
    renderDialog({ kind: "create" });
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: /Title/ }), "Night");
    fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2027-02-11" } });
    fireEvent.change(screen.getByLabelText("End time"), { target: { value: "00:00" } });
    await user.click(screen.getByRole("switch", { name: "All day" }));
    expect(screen.getByLabelText("End date")).toHaveValue("2027-02-10");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    expect(bodyOf(fetchMock, "POST")).toMatchObject({ allDay: true, startDate: "2027-02-10", endDate: "2027-02-11" });
  });

  it("says a timed-out create may have worked, and keeps nothing typed in the cache after a cancel", async () => {
    routeFetch([{ method: "POST", path: `/icloud/calendars/${WORK_ID}/events`, reply: apiError(504, "ICLOUD_TIMEOUT") }]);
    const onClose = vi.fn();
    const { queryClient } = renderDialog({ kind: "create" }, { onClose });
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: /Title/ }), "Private appointment");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/It may have been created: check the calendar before trying again/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalled();
    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toEqual([]));
    const caches = JSON.stringify([queryClient.getQueryCache().getAll().map((q) => q.state.data), queryClient.getMutationCache().getAll().map((m) => m.state)]);
    expect(caches).not.toContain("Private appointment");
  });
});

describe("EventDialog: an existing event", () => {
  it("shows a read-only event as a view with the reason and no way to change it", async () => {
    routeFetch([
      { path: `/icloud/calendars/${SHARED_ID}/events/${DENTIST}`, reply: { body: series({ calendarId: SHARED_ID, editable: false, readOnlyReason: "invitation", notes: "Line one\nLine two" }) } },
    ]);
    renderDialog({ kind: "open", event: event({ calendarId: SHARED_ID, editable: false }) });
    const dialog = await screen.findByRole("dialog", { name: "Dentist" });
    expect(await within(dialog).findByText("This event is an invitation: change it on your Apple device.")).toBeInTheDocument();
    expect(within(dialog).getByText("Main Street")).toBeInTheDocument();
    expect(within(dialog).getByText("Family (shared)")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    expect(within(dialog).getAllByRole("button", { name: "Close" })).toHaveLength(2); // the header icon and the action bar
  });

  it("edits with the etag the owner saw, and sends the repetition only when it was touched", async () => {
    const fetchMock = routeFetch([
      { path: seriesPath, reply: { body: series({ repeat: { frequency: "daily", ends: { type: "never" } } }) } },
      { method: "PATCH", path: seriesPath, reply: { body: { calendarId: WORK_ID, resource: DENTIST, etag: '"e2"' } } },
    ]);
    const onClose = vi.fn();
    renderDialog({ kind: "open", event: event({ recurring: true }) }, { onClose });
    const user = userEvent.setup();
    expect(await screen.findByText(/Changes apply to every occurrence/)).toBeInTheDocument();
    const title = screen.getByRole("textbox", { name: /Title/ });
    expect(title).toHaveValue("Dentist");
    await user.clear(title);
    await user.type(title, "Dentist (moved)");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const body = bodyOf(fetchMock, "PATCH");
    expect(body).toMatchObject({ etag: '"e1"', title: "Dentist (moved)", allDay: false, start: "2027-02-12T14:00", end: "2027-02-12T15:00" });
    expect("repeat" in body).toBe(false);
    // Text the owner did not touch is not sent: iCloud keeps what it holds, byte for byte.
    expect("location" in body || "notes" in body).toBe(false);
  });

  it("takes the new values and warns when the event changed in iCloud meanwhile", async () => {
    let reads = 0;
    const fetchMock = routeFetch([
      { path: seriesPath, reply: () => ({ body: ++reads === 1 ? series() : series({ etag: '"e9"', title: "Dentist (edited elsewhere)" }) }) },
      { method: "PATCH", path: seriesPath, reply: apiError(409, "ICLOUD_EVENT_CHANGED") },
    ]);
    renderDialog(open);
    const user = userEvent.setup();
    await user.type(await screen.findByRole("textbox", { name: /Title/ }), " typed");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("This event changed in iCloud meanwhile. Check it and save again.")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: /Title/ })).toHaveValue("Dentist (edited elsewhere)");
    // Saving again uses the new etag.
    fetchMock.mockClear();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(true));
    expect(bodyOf(fetchMock, "PATCH").etag).toBe('"e9"');
  });

  it("does not pretend the event was refreshed when the second read fails: no form, no save", async () => {
    let reads = 0;
    routeFetch([
      { path: seriesPath, reply: () => (++reads === 1 ? { body: series() } : apiError(500, "INTERNAL")) },
      { method: "PATCH", path: seriesPath, reply: apiError(409, "ICLOUD_EVENT_CHANGED") },
    ]);
    renderDialog(open);
    const user = userEvent.setup();
    await user.type(await screen.findByRole("textbox", { name: /Title/ }), " typed");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument());
    expect(screen.queryByText("This event changed in iCloud meanwhile. Check it and save again.")).not.toBeInTheDocument();
  });

  it("closes and reports when the event no longer exists", async () => {
    routeFetch([{ path: seriesPath, reply: apiError(404, "ICLOUD_NOT_FOUND", { what: "event" }) }]);
    const onGone = vi.fn();
    renderDialog(open, { onGone });
    await waitFor(() => expect(onGone).toHaveBeenCalled());
  });

  it("asks before deleting, says it deletes every occurrence of a repeating event, and deletes with the etag", async () => {
    const fetchMock = routeFetch([
      { path: seriesPath, reply: { body: series({ repeat: { frequency: "weekly", ends: { type: "never" } } }) } },
      { method: "DELETE", path: `${seriesPath}?etag=%22e1%22`, reply: { status: 204 } },
    ]);
    const onClose = vi.fn();
    renderDialog({ kind: "open", event: event({ recurring: true }) }, { onClose });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    const confirm = await screen.findByRole("dialog", { name: "Delete this event?" });
    expect(within(confirm).getByText("Delete every occurrence of this repeating event from iCloud?")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    await user.click(within(confirm).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("locks times and repetition when occurrences were changed elsewhere, but the title stays editable", async () => {
    routeFetch([{ path: seriesPath, reply: { body: series({ hasExceptions: true, repeat: { frequency: "daily", ends: { type: "never" } } }) } }]);
    renderDialog(open);
    expect(await screen.findByText(/Some occurrences were changed on another device/)).toBeInTheDocument();
    expect(screen.getByLabelText("Start date")).toBeDisabled();
    expect(screen.getByLabelText("Start time")).toBeDisabled();
    expect(screen.getByRole("switch", { name: "All day" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Repeat" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("textbox", { name: /Title/ })).toBeEnabled();
  });

  it("keeps a repetition set elsewhere unless the owner chooses to change it", async () => {
    const fetchMock = routeFetch([
      { path: seriesPath, reply: { body: series({ repeatCustom: true }) } },
      { method: "PATCH", path: seriesPath, reply: { body: { calendarId: WORK_ID, resource: DENTIST, etag: null } } },
    ]);
    renderDialog(open);
    const user = userEvent.setup();
    expect(await screen.findByText("Repeats in a way set on another device (kept)")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(true));
    expect("repeat" in bodyOf(fetchMock, "PATCH")).toBe(false);
  });
});
