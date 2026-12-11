import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import RemindersPage from "./RemindersPage";

// The people feature owns the real picker; a plain stand-in keeps this test independent of it.
vi.mock("../../components/PersonPicker", () => ({
  PersonPicker: ({ label }: { label: string }) => <span>{label}</span>,
}));

const reminder = {
  id: "01900000-0000-7000-8000-0000000000e1",
  title: "Return the book",
  notes: null,
  dueOn: "2027-03-08",
  recurrence: "none",
  doneAt: null,
  person: { id: "01900000-0000-7000-8000-0000000000a1", displayName: "Ana Example" },
  overdue: true,
  createdAt: "2027-01-01T00:00:00.000Z",
  updatedAt: "2027-01-01T00:00:00.000Z",
};
const OPEN = "/reminders?status=open&limit=200&offset=0";

describe("RemindersPage", () => {
  it("highlights overdue reminders, marks one done and creates another", async () => {
    const fetchMock = mockApi([
      { path: OPEN, body: { items: [reminder], total: 1 } },
      { method: "POST", path: `/reminders/${reminder.id}/done`, body: { ...reminder, doneAt: "2027-03-10T10:00:00.000Z", overdue: false } },
      { method: "POST", path: "/reminders", status: 201, body: reminder },
    ]);
    renderPage(<RemindersPage />, "/reminders");
    const list = await screen.findByRole("list", { name: "Reminders" });
    expect(within(list).getByText("Overdue")).toBeInTheDocument();
    expect(within(list).getByRole("link", { name: "Ana Example" })).toHaveAttribute("href", `/people/${reminder.person.id}`);

    const user = userEvent.setup();
    await user.click(within(list).getByRole("button", { name: 'Mark "Return the book" as done' }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith("/done") && init?.method === "POST")).toBe(true),
    );

    await user.click(screen.getByRole("button", { name: "New reminder" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Enter what to remember.")).toBeInTheDocument();
    await user.type(within(dialog).getByRole("textbox", { name: "Title" }), "Buy a gift");
    fireEvent.change(within(dialog).getByLabelText(/^Date/), { target: { value: "2027-04-01" } });
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const post = fetchMock.mock.calls.find(([url, init]) => String(url) === "/api/v1/reminders" && init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({
      title: "Buy a gift",
      notes: null,
      dueOn: "2027-04-01",
      recurrence: "none",
      personId: null,
    });
  });
});
