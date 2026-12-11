import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import SearchField from "./SearchField";

const ANA = "01900000-0000-7000-8000-0000000000a1";
const results = {
  people: [{ id: ANA, displayName: "Ana Example" }],
  groups: [{ id: "01900000-0000-7000-8000-00000000000a", name: "Anagram club", color: null }],
  journal: [],
};

describe("SearchField", () => {
  it("suggests results by category and opens the chosen one with the keyboard", async () => {
    mockApi([{ path: "/search?q=ana&limit=5", body: results }]);
    renderPage(<SearchField />);
    const user = userEvent.setup();
    await user.type(screen.getByRole("combobox", { name: /search people/i }), "ana");
    expect(await screen.findByText("People")).toBeInTheDocument();
    expect(screen.getByText("Groups")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Anagram club" })).toBeInTheDocument();
    await user.keyboard("{ArrowDown}{Enter}");
    expect(await screen.findByText(`navigated:/people/${ANA}`)).toBeInTheDocument();
  });

  it("opens the results page on Enter with nothing highlighted", async () => {
    mockApi([{ path: "/search?q=ana&limit=5", body: results }]);
    renderPage(<SearchField />);
    const user = userEvent.setup();
    await user.type(screen.getByRole("combobox"), "ana{Enter}");
    expect(await screen.findByText("navigated:/search")).toBeInTheDocument();
  });

  it("closes the suggestions with Escape", async () => {
    mockApi([{ path: "/search?q=ana&limit=5", body: results }]);
    renderPage(<SearchField />);
    const user = userEvent.setup();
    await user.type(screen.getByRole("combobox"), "ana");
    expect(await screen.findByRole("listbox")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("does not ask the server for a single character", async () => {
    const fetchMock = mockApi([]);
    renderPage(<SearchField />);
    await userEvent.setup().type(screen.getByRole("combobox"), "a");
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("focuses with the / shortcut, but not while typing in another field", async () => {
    renderPage(
      <>
        <SearchField />
        <input aria-label="other" />
      </>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByLabelText("other"));
    await user.keyboard("/");
    expect(screen.getByLabelText("other")).toHaveValue("/");
    await user.click(document.body);
    await user.keyboard("/");
    expect(screen.getByRole("combobox")).toHaveFocus();
    expect(screen.getByRole("combobox")).toHaveValue("");
  });
});
