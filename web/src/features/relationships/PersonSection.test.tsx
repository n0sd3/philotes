import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import PersonSection from "./PersonSection";

vi.mock("../../components/PersonPicker", () => ({
  PersonPicker: ({ onChange }: { onChange: (p: { id: string; displayName: string }) => void }) => (
    <button type="button" onClick={() => onChange({ id: "01900000-0000-7000-8000-0000000000b2", displayName: "Bruno Example" })}>
      pick person
    </button>
  ),
}));

const ME = "01900000-0000-7000-8000-0000000000a1";
const BRUNO = "01900000-0000-7000-8000-0000000000b2";
const type = (id: string, key: string, position: number) => ({ id, key, name: null, inverseTypeId: id, position });
const friend = type("01900000-0000-7000-8000-0000000000c3", "friend", 10);
const parent = type("01900000-0000-7000-8000-0000000000c4", "parent", 2);
const types = { items: [parent, friend], total: 2 };
const edge = { id: "e1", person: { id: BRUNO, displayName: "Bruno Example" }, type: parent, notes: "Raised me" };

describe("relationships PersonSection", () => {
  it("lists relationships grouped by type, linking to the other person", async () => {
    mockApi([{ path: `/people/${ME}/relationships`, body: { items: [edge], total: 1 } }]);
    renderPage(<PersonSection personId={ME} />);
    const list = await screen.findByRole("list", { name: "Parent" });
    expect(within(list).getByRole("link", { name: "Bruno Example" })).toHaveAttribute("href", `/people/${BRUNO}`);
    expect(within(list).getByText("Raised me")).toBeInTheDocument();
  });

  it("shows the empty state", async () => {
    mockApi([{ path: `/people/${ME}/relationships`, body: { items: [], total: 0 } }]);
    renderPage(<PersonSection personId={ME} />);
    expect(await screen.findByText("No relationships yet")).toBeInTheDocument();
  });

  it("adds a relationship stored from this person", async () => {
    const fetchMock = mockApi([
      { path: `/people/${ME}/relationships`, body: { items: [], total: 0 } },
      { path: "/relationship-types", body: types },
      { method: "POST", path: "/relationships", status: 201, body: edge },
    ]);
    renderPage(<PersonSection personId={ME} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Add" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Choose a person.")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "pick person" }));
    await user.click(within(dialog).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Friend" }));
    await user.type(within(dialog).getByRole("textbox", { name: "Notes" }), "School");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ fromPersonId: ME, toPersonId: BRUNO, typeId: "01900000-0000-7000-8000-0000000000c3", notes: "School" });
  });

  it("edits notes and removes after confirmation", async () => {
    const fetchMock = mockApi([
      { path: `/people/${ME}/relationships`, body: { items: [edge], total: 1 } },
      { method: "PATCH", path: "/relationships/e1", body: edge },
      { method: "DELETE", path: "/relationships/e1", status: 204 },
    ]);
    renderPage(<PersonSection personId={ME} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit notes about Bruno Example" }));
    let dialog = await screen.findByRole("dialog");
    const notes = within(dialog).getByRole("textbox", { name: "Notes" });
    await user.clear(notes);
    await user.type(notes, "Updated");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ notes: "Updated" });

    await user.click(screen.getByRole("button", { name: "Remove relationship with Bruno Example" }));
    dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(true));
  });
});
