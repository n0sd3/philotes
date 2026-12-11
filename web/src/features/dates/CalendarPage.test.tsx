import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import CalendarPage from "./CalendarPage";

const ana = { id: "01900000-0000-7000-8000-0000000000a1", displayName: "Ana Example" };
const february = {
  month: "2027-02",
  today: "2027-02-10",
  items: [
    { type: "reminder", date: "2027-02-10", reminderId: "01900000-0000-7000-8000-0000000000e1", title: "Call the bank", done: false, projected: false, person: null },
    { type: "date", date: "2027-02-28", importantDateId: "01900000-0000-7000-8000-0000000000d1", kind: "birthday", label: null, years: 27, person: ana },
  ],
};
const march = { month: "2027-03", today: "2027-02-10", items: [] };

describe("CalendarPage", () => {
  it("shows a month grid on desktop with items linking to the person, and navigates months", async () => {
    mockApi([
      { path: "/calendar", body: february },
      { path: "/calendar?month=2027-03", body: march },
    ]);
    renderPage(<CalendarPage />, "/calendar");
    expect(await screen.findByText("February 2027")).toBeInTheDocument();
    const day28 = screen.getByRole("group", { name: "February 28, 2027" });
    expect(within(day28).getByRole("link", { name: "Ana Example · Birthday · Turns 27" })).toHaveAttribute("href", `/people/${ana.id}`);
    expect(screen.getByRole("link", { name: "Call the bank" })).toHaveAttribute("href", "/reminders");

    await userEvent.setup().click(screen.getByRole("button", { name: "Next month" }));
    expect(await screen.findByText("March 2027")).toBeInTheDocument();
  });

  it("shows an agenda list on phones, with an empty state", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    mockApi([
      { path: "/calendar", body: february },
      { path: "/calendar?month=2027-03", body: march },
    ]);
    renderPage(<CalendarPage />, "/calendar");
    const agenda = await screen.findByRole("list", { name: "Calendar" });
    expect(within(agenda).getByText("Sunday, February 28")).toBeInTheDocument();
    expect(within(agenda).getByRole("link", { name: /Ana Example · Birthday/ })).toHaveAttribute("href", `/people/${ana.id}`);

    await userEvent.setup().click(screen.getByRole("button", { name: "Next month" }));
    expect(await screen.findByText("Nothing on the calendar this month")).toBeInTheDocument();
  });
});
