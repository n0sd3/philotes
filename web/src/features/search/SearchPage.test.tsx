import { act, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import SearchPage from "./SearchPage";

const ANA = "01900000-0000-7000-8000-0000000000a1";

// renderPage uses its path as both route pattern and URL, so the query string is set by navigating afterwards.
async function renderAt(url: string) {
  const { router } = renderPage(<SearchPage />, "/search");
  await act(() => router.navigate(url));
}

describe("SearchPage", () => {
  it("lists results by category with links", async () => {
    mockApi([
      {
        path: "/search?q=ana&limit=20",
        body: {
          people: [{ id: ANA, displayName: "Ana Example" }],
          groups: [{ id: "01900000-0000-7000-8000-00000000000a", name: "Anagram club", color: null }],
          journal: [
            { id: "01900000-0000-7000-8000-0000000000e1", happenedOn: "2026-03-01", kind: "note", title: "Coffee with Ana", snippet: "We talked." },
          ],
        },
      },
    ]);
    await renderAt("/search?q=ana");
    const people = await screen.findByRole("list", { name: "People" });
    expect(within(people).getByRole("link", { name: "Ana Example" })).toHaveAttribute("href", `/people/${ANA}`);
    expect(within(screen.getByRole("list", { name: "Groups" })).getByRole("link", { name: "Anagram club" })).toHaveAttribute("href", "/groups");
    const journal = within(screen.getByRole("list", { name: "Journal" })).getByRole("link", { name: /Coffee with Ana/ });
    expect(journal).toHaveAttribute("href", "/journal?q=ana");
    expect(within(journal).getByText(/We talked\./)).toBeInTheDocument();
  });

  it("explains a query that is too short without calling the server", async () => {
    const fetchMock = mockApi([]);
    await renderAt("/search?q=a");
    expect(await screen.findByText("Type at least 2 characters")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the empty and the error states", async () => {
    mockApi([{ path: "/search?q=zzz&limit=20", body: { people: [], groups: [], journal: [] } }]);
    await renderAt("/search?q=zzz");
    expect(await screen.findByText('Nothing found for "zzz"')).toBeInTheDocument();
  });

  it("shows the error state with retry", async () => {
    mockApi([{ path: "/search?q=ana&limit=20", status: 500, body: { error: { code: "INTERNAL_ERROR", message: "x" } } }]);
    await renderAt("/search?q=ana");
    expect(await screen.findByText("Server error. Please try again shortly.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
