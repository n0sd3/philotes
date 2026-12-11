import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import PeopleListPage from "./PeopleListPage";

const GROUPS = { path: "/groups?limit=200&offset=0", body: { items: [], total: 0 } };
const FIRST_PAGE = "/people?sort=name&limit=50&offset=0";

const ana = {
  id: "01900000-0000-7000-8000-0000000000a1",
  displayName: "Ana Example",
  nickname: "Aninha",
  favorite: true,
  primaryPhone: "+1 555 0100",
  primaryEmail: "ana@example.com",
  groups: [{ id: "01900000-0000-7000-8000-00000000000a", name: "Family", color: "#43a047" }],
  lastContactAt: null,
  keepInTouchDays: null,
};
const bruno = { ...ana, id: "01900000-0000-7000-8000-0000000000b1", displayName: "Bruno Example", nickname: null, favorite: false, groups: [] };

describe("PeopleListPage", () => {
  it("lists people with contact and groups, and loads more", async () => {
    mockApi([
      GROUPS,
      { path: FIRST_PAGE, body: { items: [ana], total: 2 } },
      { path: "/people?sort=name&limit=50&offset=1", body: { items: [bruno], total: 2 } },
    ]);
    renderPage(<PeopleListPage />);
    const list = await screen.findByRole("list", { name: "People" });
    const row = within(list).getByRole("link", { name: /Ana Example/ });
    expect(row).toHaveAttribute("href", `/people/${ana.id}`);
    expect(within(row).getByText("(Aninha)")).toBeInTheDocument();
    expect(within(row).getByText("+1 555 0100 · ana@example.com")).toBeInTheDocument();
    expect(within(row).getByText("Family")).toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole("button", { name: "Load more" }));
    expect(await within(list).findByText("Bruno Example")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("tells an empty address book from an empty search", async () => {
    mockApi([
      GROUPS,
      { path: FIRST_PAGE, body: { items: [], total: 0 } },
      { path: "/people?q=jose&sort=name&limit=50&offset=0", body: { items: [], total: 0 } },
    ]);
    renderPage(<PeopleListPage />);
    expect(await screen.findByText("No people yet")).toBeInTheDocument();

    await userEvent.setup().type(screen.getByRole("searchbox", { name: "Search people" }), "jose");
    expect(await screen.findByText("Nothing found")).toBeInTheDocument();
  });

  it("shows the error state", async () => {
    mockApi([GROUPS, { path: FIRST_PAGE, status: 500, body: { error: { code: "INTERNAL_ERROR", message: "x" } } }]);
    renderPage(<PeopleListPage />);
    expect(await screen.findByText("Server error. Please try again shortly.")).toBeInTheDocument();
  });
});
