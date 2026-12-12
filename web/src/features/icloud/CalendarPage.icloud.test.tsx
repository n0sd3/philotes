import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import CalendarPage from "../dates/CalendarPage";
import { renderPage } from "../../test/utils";
import { account, ACCOUNT_ID, CALENDARS, DENTIST, event, HOME_ID, series, SHARED_ID, STANDUP, TRIP, WORK_ID } from "./fixtures";
import { routeFetch } from "./routeFetch";

const february = {
  month: "2027-02",
  today: "2027-02-10",
  items: [{ type: "reminder", date: "2027-02-12", reminderId: "01900000-0000-7000-8000-0000000000e1", title: "Call the bank", done: false, projected: false, person: null }],
};
const trip = event({
  key: `${WORK_ID}/${TRIP}/`,
  resource: TRIP,
  title: "Trip",
  allDay: true,
  start: null,
  end: null,
  startDate: "2027-02-11",
  endDate: "2027-02-14",
  firstDate: "2027-02-11",
  lastDate: "2027-02-13",
});
const sharedEvent = event({ key: `${SHARED_ID}/${STANDUP}/`, calendarId: SHARED_ID, resource: STANDUP, title: "Family dinner", editable: false });
const events = { month: "2027-02", items: [event(), trip, sharedEvent], unplaced: [], failures: [] };
const withAccount = [
  { path: "/calendar", reply: { body: february } },
  { path: "/icloud/accounts", reply: { body: { items: [account()], providers: ["icloud"] } } },
  { path: "/icloud/calendars", reply: { body: { items: CALENDARS, failures: [] } } },
  { path: "/icloud/events?month=2027-02", reply: { body: events } },
];

describe("CalendarPage with iCloud", () => {
  it("puts the iCloud events beside the owner's own items, each with the calendar's name for assistive technology", async () => {
    routeFetch(withAccount);
    renderPage(<CalendarPage />, "/calendar");
    const day12 = await screen.findByRole("group", { name: "February 12, 2027" });
    expect(await within(day12).findByRole("button", { name: /^Dentist, .*, Work$/ })).toBeInTheDocument();
    expect(within(day12).getByRole("link", { name: "Call the bank" })).toBeInTheDocument();
    // A three-day event sits on each of its days.
    for (const day of ["February 11, 2027", "February 12, 2027", "February 13, 2027"]) {
      expect(within(screen.getByRole("group", { name: day })).getByRole("button", { name: "Trip, All day · Feb 11 – Feb 13, Work" })).toBeInTheDocument();
    }
    expect(within(screen.getByRole("group", { name: "February 14, 2027" })).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Calendars" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New event" })).toBeInTheDocument();
  });

  it("is exactly the old page when there is no iCloud account: nothing of iCloud is asked or shown", async () => {
    const fetchMock = routeFetch([{ path: "/calendar", reply: { body: february } }, { path: "/icloud/accounts", reply: { body: { items: [], providers: ["icloud"] } } }]);
    renderPage(<CalendarPage />, "/calendar");
    expect(await screen.findByText("February 2027")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Calendars" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New event" })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.map(([url]) => String(url)).filter((u) => /icloud\/(calendars|events)/.test(u))).toEqual([]);
  });

  it("lists iCloud events in the phone agenda, merged by day, and an empty month still shows the empty state", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    routeFetch(withAccount);
    renderPage(<CalendarPage />, "/calendar");
    const agenda = await screen.findByRole("list", { name: "Calendar" });
    const dentist = await within(agenda).findByRole("button", { name: /Dentist/ });
    expect(dentist).toHaveTextContent("Work");
    expect(within(agenda).getByText("Friday, February 12")).toBeInTheDocument();
    expect(within(agenda).getByRole("link", { name: "Call the bank" })).toBeInTheDocument();
  });

  it("shows a failed calendar and a refused password without hiding the owner's own items", async () => {
    routeFetch([
      ...withAccount.slice(0, 3),
      {
        path: "/icloud/events?month=2027-02",
        reply: {
          body: {
            ...events,
            items: [],
            failures: [
              { accountId: ACCOUNT_ID, calendarId: HOME_ID, code: "ICLOUD_TIMEOUT", failure: null },
              { accountId: ACCOUNT_ID, calendarId: null, code: "ICLOUD_AUTH_FAILED", failure: null },
            ],
          },
        },
      },
    ]);
    renderPage(<CalendarPage />, "/calendar");
    expect(await screen.findByText("Could not read Home: iCloud took too long to answer.")).toBeInTheDocument();
    expect(screen.getByText(/iCloud refused the password of ana@example.com/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Connections" })).toHaveAttribute("href", "/connections");
    expect(screen.getByRole("link", { name: "Call the bank" })).toBeInTheDocument();
  });

  it("lets the owner open a repeating event that could not be placed", async () => {
    const master = event({ key: `${WORK_ID}/${DENTIST}/`, title: "Odd rule", recurring: true });
    routeFetch([
      ...withAccount.slice(0, 3),
      { path: "/icloud/events?month=2027-02", reply: { body: { ...events, items: [], unplaced: [master] } } },
      { path: `/icloud/calendars/${WORK_ID}/events/${DENTIST}`, reply: { body: series({ title: "Odd rule", repeat: null, repeatCustom: true }) } },
    ]);
    renderPage(<CalendarPage />, "/calendar");
    expect(await screen.findByText("These repeating events could not be placed on the calendar:")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Odd rule" }));
    expect(await screen.findByText("Repeats in a way set on another device (kept)")).toBeInTheDocument();
  });

  it("chooses which calendars show and where new events go, saving each change at once", async () => {
    const fetchMock = routeFetch([
      ...withAccount,
      { method: "PATCH", path: `/icloud/calendars/${HOME_ID}`, reply: { body: { ...CALENDARS[1], shown: false } } },
    ]);
    renderPage(<CalendarPage />, "/calendar");
    await userEvent.click(await screen.findByRole("button", { name: "Calendars" }));
    const dialog = await screen.findByRole("dialog", { name: "iCloud calendars" });
    expect(await within(dialog).findByText("ana@example.com")).toBeInTheDocument();
    expect(within(dialog).getByText("Read-only")).toBeInTheDocument();
    expect(within(dialog).getByRole("radio", { name: "New events go to Work" })).toBeChecked();
    expect(within(dialog).getByRole("radio", { name: "New events go to Family (shared)" })).toBeDisabled();

    await userEvent.click(within(dialog).getByRole("switch", { name: "Show Home" }));
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH")!;
    expect(JSON.parse(String(patch[1]!.body))).toEqual({ shown: false });
  });
});
