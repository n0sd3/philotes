import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import TrashPage from "./TrashPage";

const ana = {
  kind: "person",
  id: "01900000-0000-7000-8000-00000000000a",
  title: "Ana Example",
  happenedOn: null,
  merged: false,
  deletedAt: "2027-03-01T10:00:00.000Z",
  purgeAt: "2027-03-31T10:00:00.000Z",
};
const merged = { ...ana, id: "01900000-0000-7000-8000-00000000000b", title: "Bob Example", merged: true };
const entry = {
  ...ana,
  kind: "journal",
  id: "01900000-0000-7000-8000-00000000000c",
  title: "Lunch",
  happenedOn: "2027-02-20",
};
const listed = { path: "/trash", body: { items: [ana, merged, entry], total: 3 } };

describe("TrashPage", () => {
  it("groups people and journal entries and explains why a merged person cannot be restored", async () => {
    mockApi([listed]);
    renderPage(<TrashPage />);
    const people = await screen.findByRole("list", { name: "People" });
    expect(within(people).getByText("Ana Example")).toBeInTheDocument();
    expect(within(people).getByText("Merged into another person: it cannot be restored.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restore Bob Example" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Restore Ana Example" })).toBeEnabled();
    expect(within(screen.getByRole("list", { name: "Journal entries" })).getByText("Lunch")).toBeInTheDocument();
  });

  it("shows the empty state and keeps the empty button disabled", async () => {
    mockApi([{ path: "/trash", body: { items: [], total: 0 } }]);
    renderPage(<TrashPage />);
    expect(await screen.findByText("The trash is empty")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Empty trash" })).toBeDisabled();
  });

  it("restores an item", async () => {
    const fetchMock = mockApi([listed, { method: "POST", path: `/trash/people/${ana.id}/restore`, status: 204 }]);
    renderPage(<TrashPage />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Restore Ana Example" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    expect(fetchMock.mock.calls.find(([, init]) => init?.method === "POST")![0]).toBe(`/api/v1/trash/people/${ana.id}/restore`);
  });

  it("asks before deleting an entry forever", async () => {
    const fetchMock = mockApi([listed, { method: "DELETE", path: `/trash/journal/${entry.id}`, status: 204 }]);
    renderPage(<TrashPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Delete Lunch forever" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/This cannot be undone/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: "Delete forever" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(true));
    expect(fetchMock.mock.calls.find(([, init]) => init?.method === "DELETE")![0]).toBe(`/api/v1/trash/journal/${entry.id}`);
  });

  it("empties the whole trash after confirmation", async () => {
    const fetchMock = mockApi([listed, { method: "DELETE", path: "/trash", status: 204 }]);
    renderPage(<TrashPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Empty trash" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Empty trash" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(true));
    expect(fetchMock.mock.calls.find(([, init]) => init?.method === "DELETE")![0]).toBe("/api/v1/trash");
  });
});
