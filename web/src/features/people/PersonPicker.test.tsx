import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PersonPicker } from "../../components/PersonPicker";
import { mockApi, renderPage } from "../../test/utils";

const summary = (id: string, displayName: string) => ({
  id,
  displayName,
  nickname: null,
  favorite: false,
  primaryPhone: null,
  primaryEmail: null,
  groups: [],
  lastContactAt: null,
  keepInTouchDays: null,
});
const ana = summary("01900000-0000-7000-8000-0000000000a1", "Ana Example");
const anabel = summary("01900000-0000-7000-8000-0000000000a2", "Anabel Example");

describe("PersonPicker", () => {
  it("searches the server as the user types and leaves out excluded people", async () => {
    const fetchMock = mockApi([
      { path: "/people?limit=20", body: { items: [], total: 0 } },
      { path: "/people?q=ana&limit=20", body: { items: [ana, anabel], total: 2 } },
    ]);
    const onChange = vi.fn();
    renderPage(<PersonPicker label="Person" value={null} onChange={onChange} excludeIds={[ana.id]} />);
    const user = userEvent.setup();
    await user.type(screen.getByRole("combobox", { name: "Person" }), "ana");

    const option = await screen.findByRole("option", { name: "Anabel Example" });
    expect(screen.queryByRole("option", { name: "Ana Example" })).not.toBeInTheDocument();
    await user.click(option);
    expect(onChange).toHaveBeenCalledWith({ id: anabel.id, displayName: "Anabel Example" });
    await waitFor(() => expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain("/api/v1/people?q=ana&limit=20"));
  });
});
