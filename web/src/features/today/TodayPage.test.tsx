import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import TodayPage from "./TodayPage";

const ana = { id: "01900000-0000-7000-8000-0000000000a1", displayName: "Ana Example" };
const me = { id: "x", displayName: "Owner Example", email: "owner@example.com", locale: "en", timezone: "UTC", theme: "system" };
const base = { today: "2027-03-10", peopleTotal: 0, upcomingDates: [], reminders: [], keepInTouch: [], recentJournal: [] };
const status = { path: "/setup/status", body: { needsSetup: false } };
const meRoute = { path: "/auth/me", body: me };

const full = {
  ...base,
  peopleTotal: 1,
  upcomingDates: [{ importantDateId: "d1", kind: "birthday", label: null, person: ana, date: "2027-03-12", daysUntil: 2, years: 37 }],
  reminders: [
    {
      id: "r1",
      title: "Return the book",
      notes: null,
      dueOn: "2027-03-08",
      recurrence: "none",
      doneAt: null,
      person: ana,
      overdue: true,
      createdAt: "2027-01-01T00:00:00.000Z",
      updatedAt: "2027-01-01T00:00:00.000Z",
    },
  ],
  keepInTouch: [
    {
      ...ana,
      nickname: null,
      favorite: false,
      primaryPhone: null,
      primaryEmail: null,
      groups: [],
      lastContactAt: null,
      keepInTouchDays: 30,
      daysOverdue: 12,
    },
  ],
  recentJournal: [
    { id: "j1", happenedOn: "2027-03-09", kind: "call", title: "Called Ana", body: null, people: [ana], createdAt: "2027-03-09T10:00:00.000Z", updatedAt: "2027-03-09T10:00:00.000Z" },
  ],
};

describe("TodayPage", () => {
  it("greets the owner and shows one card per block with quick actions", async () => {
    const fetchMock = mockApi([
      status,
      meRoute,
      { path: "/today", body: full },
      { method: "POST", path: "/reminders/r1/done", body: {} },
      { method: "POST", path: `/people/${ana.id}/contacted`, body: {} },
    ]);
    renderPage(<TodayPage />);
    expect(await screen.findByRole("heading", { name: "Hello, Owner Example" })).toBeInTheDocument();

    const dates = (await screen.findByRole("heading", { name: "Coming up" })).closest("section")!;
    expect(within(dates).getByRole("link", { name: "Ana Example" })).toHaveAttribute("href", `/people/${ana.id}`);
    expect(within(dates).getByText(/Birthday · Turns 37 · In 2 days/)).toBeInTheDocument();
    expect(screen.getByText("Return the book")).toBeInTheDocument();
    expect(screen.getByText("12 days overdue")).toBeInTheDocument();
    expect(screen.getByText("Called Ana")).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: 'Mark "Return the book" as done' }));
    await user.click(screen.getByRole("button", { name: "Mark Ana Example as contacted today" }));
    const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "POST").map(([url]) => String(url));
    await waitFor(() => expect(posts()).toEqual(["/api/v1/reminders/r1/done", `/api/v1/people/${ana.id}/contacted`]));
  });

  it("shows a failed quick action inside its card", async () => {
    const serverError = { status: 500, body: { error: { code: "INTERNAL_ERROR", message: "x" } } };
    mockApi([status, meRoute, { path: "/today", body: full }, { method: "POST", path: "/reminders/r1/done", ...serverError }]);
    renderPage(<TodayPage />);
    await userEvent.setup().click(await screen.findByRole("button", { name: 'Mark "Return the book" as done' }));
    const reminders = screen.getByText("Return the book").closest("section")!;
    expect(await within(reminders).findByRole("alert")).toHaveTextContent("Server error. Please try again shortly.");
  });

  it("shows each empty block once there are people", async () => {
    mockApi([status, meRoute, { path: "/today", body: { ...base, peopleTotal: 3 } }]);
    renderPage(<TodayPage />);
    expect(await screen.findByText("No important dates in the next 14 days")).toBeInTheDocument();
    expect(screen.getByText("Nothing to remember this week")).toBeInTheDocument();
    expect(screen.getByText("You are up to date with everyone")).toBeInTheDocument();
    expect(screen.getByText("No journal entries yet")).toBeInTheDocument();
  });

  it("guides a brand-new instance to its first steps", async () => {
    mockApi([status, meRoute, { path: "/today", body: base }]);
    renderPage(<TodayPage />);
    expect(await screen.findByText("Welcome! Let's add your first person")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Import contacts" })).toHaveAttribute("href", "/import-export");
    expect(screen.queryByRole("heading", { name: "Coming up" })).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Add person" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("shows an error state with retry", async () => {
    mockApi([status, meRoute, { path: "/today", status: 500, body: { error: { code: "INTERNAL_ERROR", message: "x" } } }]);
    renderPage(<TodayPage />);
    expect(await screen.findByText("Server error. Please try again shortly.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
