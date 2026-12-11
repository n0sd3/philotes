import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import SettingsSection from "./SettingsSection";

const types = {
  items: [
    { id: "t1", key: "friend", name: null, inverseTypeId: "t1", position: 0 },
    { id: "t2", key: null, name: "Godparent", inverseTypeId: "t3", position: 1 },
    { id: "t3", key: null, name: "Godchild", inverseTypeId: "t2", position: 2 },
  ],
  total: 3,
};

describe("relationships SettingsSection", () => {
  it("shows system types read-only and custom types with actions", async () => {
    mockApi([{ path: "/relationship-types", body: types }]);
    renderPage(<SettingsSection />);
    const system = await screen.findByRole("list", { name: "Built-in types" });
    expect(within(system).getByText("Friend")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Delete Friend/ })).not.toBeInTheDocument();
    expect(screen.getByText("Inverse: Godchild")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rename Godparent" })).toBeInTheDocument();
  });

  it("creates a type with an inverse", async () => {
    const fetchMock = mockApi([
      { path: "/relationship-types", body: types },
      { method: "POST", path: "/relationship-types", status: 201, body: types.items[1] },
    ]);
    renderPage(<SettingsSection />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "New type" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: /^Name/ }), "Teacher");
    await user.click(within(dialog).getByRole("switch"));
    await user.type(within(dialog).getByRole("textbox", { name: /Name of the other side/ }), "Student");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ name: "Teacher", inverseName: "Student" });
  });

  it("explains why a type in use cannot be deleted", async () => {
    mockApi([
      { path: "/relationship-types", body: types },
      { method: "DELETE", path: "/relationship-types/t2", status: 409, body: { error: { code: "RELATIONSHIP_TYPE_IN_USE", message: "x" } } },
    ]);
    renderPage(<SettingsSection />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Delete Godparent" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await within(dialog).findByText(/This type is in use/)).toBeInTheDocument();
  });
});
