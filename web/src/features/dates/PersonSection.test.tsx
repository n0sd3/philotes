import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import PersonSection from "./PersonSection";

const personId = "01900000-0000-7000-8000-0000000000a1";
const birthday = {
  id: "01900000-0000-7000-8000-0000000000d1",
  personId,
  kind: "birthday",
  label: null,
  month: 3,
  day: 14,
  year: 1990,
  recurring: true,
  remindDaysBefore: 7,
  notes: null,
  nextOccurrence: "2027-03-14",
  daysUntil: 5,
  years: 37,
  createdAt: "2027-01-01T00:00:00.000Z",
  updatedAt: "2027-01-01T00:00:00.000Z",
};

describe("PersonSection (dates)", () => {
  it("lists a person's dates with next occurrence and age", async () => {
    mockApi([{ path: `/people/${personId}/dates`, body: { items: [birthday], total: 1 } }]);
    renderPage(<PersonSection personId={personId} />);
    const list = await screen.findByRole("list", { name: "Important dates" });
    expect(within(list).getByText("Birthday")).toBeInTheDocument();
    expect(within(list).getByText("March 14, 1990 · In 5 days · Turns 37")).toBeInTheDocument();
    expect(within(list).getByRole("button", { name: "Delete Birthday" })).toBeInTheDocument();
  });

  it("shows the empty state and adds a date", async () => {
    const fetchMock = mockApi([
      { path: `/people/${personId}/dates`, body: { items: [], total: 0 } },
      { method: "POST", path: `/people/${personId}/dates`, status: 201, body: birthday },
    ]);
    renderPage(<PersonSection personId={personId} />);
    expect(await screen.findByText("No important dates yet")).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Add date" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: "Year (optional)" }), "1990");
    await user.type(within(dialog).getByRole("textbox", { name: "Remind me days before" }), "7");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({
      kind: "birthday",
      label: null,
      month: 1,
      day: 1,
      year: 1990,
      recurring: true,
      remindDaysBefore: 7,
      notes: null,
    });
  });
});
