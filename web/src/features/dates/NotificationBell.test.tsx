import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import NotificationBell from "./NotificationBell";

const ana = { id: "01900000-0000-7000-8000-0000000000a1", displayName: "Ana Example" };
const base = { readAt: null, createdAt: "2027-03-10T12:00:00.000Z" };

describe("NotificationBell", () => {
  it("shows the unread count, lists notifications with links and marks them read", async () => {
    const fetchMock = mockApi([
      {
        path: "/notifications?limit=20&offset=0",
        body: {
          items: [
            { ...base, id: "01900000-0000-7000-8000-0000000000n1", kind: "date", message: "date_birthday", params: { years: 37 }, person: ana, dueOn: "2027-03-14" },
            { ...base, id: "01900000-0000-7000-8000-0000000000n2", kind: "reminder", message: "reminder", params: { title: "Call the bank" }, person: null, dueOn: "2027-03-10" },
          ],
          total: 2,
          unread: 2,
        },
      },
      { method: "POST", path: "/notifications/read-all", status: 204 },
    ]);
    renderPage(<NotificationBell />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Notifications, 2 unread" }));

    const list = await screen.findByRole("list", { name: "Notifications" });
    expect(within(list).getByRole("link", { name: /Birthday of Ana Example/ })).toHaveAttribute("href", `/people/${ana.id}`);
    expect(within(list).getByText("March 14, 2027 · Turns 37")).toBeInTheDocument();
    expect(within(list).getByRole("link", { name: /Call the bank/ })).toHaveAttribute("href", "/reminders");

    await user.click(screen.getByRole("button", { name: "Mark all as read" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/notifications/read-all"))).toBe(true));
  });
});
