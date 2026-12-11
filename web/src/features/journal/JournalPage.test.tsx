import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import JournalPage from "./JournalPage";

// The real picker belongs to the people feature: a button stands in for "choose Ana".
vi.mock("../../components/PersonPicker", () => ({
  PersonPicker: ({ label, onChange }: { label: string; onChange: (p: { id: string; displayName: string } | null) => void }) => (
    <button type="button" onClick={() => onChange({ id: "01900000-0000-7000-8000-0000000000aa", displayName: "Ana Example" })}>
      {label}
    </button>
  ),
}));

const ANA = { id: "01900000-0000-7000-8000-0000000000aa", displayName: "Ana Example" };
const entry = (n: number, happenedOn: string, title: string) => ({
  id: `01900000-0000-7000-8000-00000000010${n}`,
  happenedOn,
  kind: "call",
  title,
  body: null,
  people: [ANA],
  createdAt: "2026-03-01T00:00:00.000Z",
  updatedAt: "2026-03-01T00:00:00.000Z",
});
const LIST = "/journal?limit=20&offset=0";

describe("JournalPage", () => {
  it("shows the timeline grouped by month", async () => {
    const items = [entry(1, "2026-03-10", "Coffee with Ana"), entry(2, "2026-02-02", "Birthday call")];
    mockApi([{ path: LIST, body: { items, total: 2 } }]);
    renderPage(<JournalPage />, "/journal");
    expect(await screen.findByRole("heading", { name: "March 2026" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "February 2026" })).toBeInTheDocument();
    const march = screen.getByRole("region", { name: "March 2026" });
    expect(within(march).getByText("Coffee with Ana")).toBeInTheDocument();
    expect(within(march).getByText("Call")).toBeInTheDocument();
    expect(within(march).getByText("Ana Example")).toBeInTheDocument();
  });

  it("shows the empty state", async () => {
    mockApi([{ path: LIST, body: { items: [], total: 0 } }]);
    renderPage(<JournalPage />, "/journal");
    expect(await screen.findByText("No entries yet")).toBeInTheDocument();
  });

  it("shows the error state", async () => {
    mockApi([{ path: LIST, status: 500, body: { error: { code: "INTERNAL_ERROR", message: "x" } } }]);
    renderPage(<JournalPage />, "/journal");
    expect(await screen.findByText("Server error. Please try again shortly.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("loads more entries", async () => {
    const fetchMock = mockApi([
      { path: LIST, body: { items: [entry(1, "2026-03-10", "First")], total: 2 } },
      { path: "/journal?limit=20&offset=1", body: { items: [entry(2, "2026-03-09", "Second")], total: 2 } },
    ]);
    renderPage(<JournalPage />, "/journal");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Second")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/journal?limit=20&offset=1", expect.anything());
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("filters by the person in the URL", async () => {
    mockApi([
      { path: LIST, body: { items: [entry(1, "2026-03-10", "Everyone")], total: 1 } },
      { path: `/journal?personId=${ANA.id}&limit=20&offset=0`, body: { items: [entry(2, "2026-03-10", "Mine")], total: 1 } },
    ]);
    // Arrive while the page is open, the way a link inside the app does.
    const { router } = renderPage(<JournalPage />, "/journal");
    expect(await screen.findByText("Everyone")).toBeInTheDocument();
    await act(() => router.navigate(`/journal?personId=${ANA.id}`));
    expect(await screen.findByText("Mine")).toBeInTheDocument();
    expect(screen.queryByText("Everyone")).not.toBeInTheDocument();
  });

  it("starts filtered by the words of a search result (?q=)", async () => {
    mockApi([{ path: "/journal?q=coffee&limit=20&offset=0", body: { items: [entry(1, "2026-03-10", "Coffee with Ana")], total: 1 } }]);
    renderPage(<JournalPage />, "/journal", "/journal?q=coffee");
    expect(await screen.findByText("Coffee with Ana")).toBeInTheDocument();
  });

  it("adds an entry linked to a chosen person", async () => {
    const fetchMock = mockApi([
      { path: LIST, body: { items: [], total: 0 } },
      { method: "POST", path: "/journal", status: 201, body: entry(1, "2026-03-10", "Lunch") },
    ]);
    renderPage(<JournalPage />, "/journal");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "New entry" }));
    const dialog = await screen.findByRole("dialog");

    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Enter a title or some text.")).toBeInTheDocument();

    await user.type(within(dialog).getByRole("textbox", { name: "Title" }), "Lunch");
    await user.click(within(dialog).getByRole("button", { name: "Add a person" }));
    expect(within(dialog).getByText("Ana Example")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
      kind: "note",
      title: "Lunch",
      body: "",
      personIds: [ANA.id],
    });
  });

  it("asks for confirmation before deleting", async () => {
    const item = entry(1, "2026-03-10", "Coffee with Ana");
    const fetchMock = mockApi([
      { path: LIST, body: { items: [item], total: 1 } },
      { method: "DELETE", path: `/journal/${item.id}`, status: 204 },
    ]);
    renderPage(<JournalPage />, "/journal");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Delete Coffee with Ana" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("The entry will be moved to the trash.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(true));
  });
});
