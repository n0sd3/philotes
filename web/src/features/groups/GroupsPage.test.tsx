import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import GroupsPage from "./GroupsPage";

const family = {
  id: "01900000-0000-7000-8000-00000000000a",
  name: "Family",
  color: "#43a047",
  description: "Close relatives",
  memberCount: 3,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("GroupsPage", () => {
  it("lists groups with their member count", async () => {
    mockApi([{ path: "/groups?limit=200&offset=0", body: { items: [family], total: 1 } }]);
    renderPage(<GroupsPage />);
    const list = await screen.findByRole("list", { name: "Groups" });
    expect(within(list).getByText("Family")).toBeInTheDocument();
    expect(within(list).getByText("3 people · Close relatives")).toBeInTheDocument();
  });

  it("shows the empty state and creates a group", async () => {
    const fetchMock = mockApi([
      { path: "/groups?limit=200&offset=0", body: { items: [], total: 0 } },
      { method: "POST", path: "/groups", status: 201, body: { ...family, description: null, color: null } },
    ]);
    renderPage(<GroupsPage />);
    expect(await screen.findByText("No groups yet")).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "New group" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Enter the group name.")).toBeInTheDocument();

    await user.type(within(dialog).getByRole("textbox", { name: /name/i }), "Family");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ name: "Family", color: null, description: null });
  });

  it("shows the error state with retry", async () => {
    mockApi([
      { path: "/groups?limit=200&offset=0", status: 500, body: { error: { code: "INTERNAL_ERROR", message: "x" } } },
    ]);
    renderPage(<GroupsPage />);
    expect(await screen.findByText("Server error. Please try again shortly.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("asks for confirmation before deleting", async () => {
    const fetchMock = mockApi([
      { path: "/groups?limit=200&offset=0", body: { items: [family], total: 1 } },
      { method: "DELETE", path: `/groups/${family.id}`, status: 204 },
    ]);
    renderPage(<GroupsPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Delete Family" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/will be deleted/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(true));
    const [url] = fetchMock.mock.calls.find(([, init]) => init?.method === "DELETE")!;
    expect(url).toBe(`/api/v1/groups/${family.id}`);
  });

  it("edits a group through PATCH on its own URL", async () => {
    const fetchMock = mockApi([
      { path: "/groups?limit=200&offset=0", body: { items: [family], total: 1 } },
      { method: "PATCH", path: `/groups/${family.id}`, body: { ...family, name: "Relatives" } },
    ]);
    renderPage(<GroupsPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit Family" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByRole("textbox", { name: /name/i });
    expect(name).toHaveValue("Family");
    await user.clear(name);
    await user.type(name, "Relatives");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const [url, init] = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH")!;
    expect(url).toBe(`/api/v1/groups/${family.id}`);
    expect(JSON.parse(String(init?.body))).toEqual({ name: "Relatives", color: "#43a047", description: "Close relatives" });
  });

  it("shows the translated message when the name is taken and keeps the dialog open", async () => {
    mockApi([
      { path: "/groups?limit=200&offset=0", body: { items: [], total: 0 } },
      { method: "POST", path: "/groups", status: 409, body: { error: { code: "GROUP_NAME_TAKEN", message: "x" } } },
    ]);
    renderPage(<GroupsPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "New group" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: /name/i }), "Family");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("A group with this name already exists.")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("names the colour swatches and explains an over-long description", async () => {
    mockApi([{ path: "/groups?limit=200&offset=0", body: { items: [], total: 0 } }]);
    renderPage(<GroupsPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "New group" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Green" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "No colour" })).toBeInTheDocument();

    await user.type(within(dialog).getByRole("textbox", { name: /name/i }), "Family");
    fireEvent.change(within(dialog).getByRole("textbox", { name: /description/i }), { target: { value: "x".repeat(1001) } });
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Description is too long (at most 1000 characters).")).toBeInTheDocument();
  });
});
