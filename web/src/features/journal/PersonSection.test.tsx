import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import PersonSection from "./PersonSection";

vi.mock("../../components/PersonPicker", () => ({ PersonPicker: () => null }));

const PERSON = "01900000-0000-7000-8000-0000000000aa";
const LIST = `/journal?personId=${PERSON}&limit=5&offset=0`;
const entry = {
  id: "01900000-0000-7000-8000-000000000101",
  happenedOn: "2026-03-10",
  kind: "meeting",
  title: "Dinner",
  body: "Talked about the trip",
  people: [{ id: PERSON, displayName: "Ana Example" }],
  createdAt: "2026-03-01T00:00:00.000Z",
  updatedAt: "2026-03-01T00:00:00.000Z",
};

describe("journal PersonSection", () => {
  it("shows the latest entries and a link to the full journal", async () => {
    mockApi([{ path: LIST, body: { items: [entry], total: 7 } }]);
    renderPage(<PersonSection personId={PERSON} />);
    expect(await screen.findByText("Dinner")).toBeInTheDocument();
    expect(screen.getByText("Talked about the trip")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View all (7 entries)" })).toHaveAttribute("href", `/journal?personId=${PERSON}`);
  });

  it("shows an empty text", async () => {
    mockApi([{ path: LIST, body: { items: [], total: 0 } }]);
    renderPage(<PersonSection personId={PERSON} />);
    expect(await screen.findByText("No entries with this person yet.")).toBeInTheDocument();
  });

  it("adds an entry already linked to the person", async () => {
    const fetchMock = mockApi([
      { path: LIST, body: { items: [], total: 0 } },
      // The name comes from the person query the Person page already holds, even with no entries yet.
      { path: `/people/${PERSON}`, body: { id: PERSON, displayName: "Ana Example" } },
      { method: "POST", path: "/journal", status: 201, body: entry },
    ]);
    const { queryClient } = renderPage(<PersonSection personId={PERSON} />);
    await waitFor(() => expect(queryClient.getQueryData(["people", "detail", PERSON])).toBeDefined());
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "New entry" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Ana Example")).toBeInTheDocument();
    await user.type(within(dialog).getByRole("textbox", { name: "Title" }), "Call");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({ title: "Call", personIds: [PERSON] });
  });
});
