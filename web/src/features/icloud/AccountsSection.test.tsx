import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import AccountsSection from "./AccountsSection";
import { account, ACCOUNT_ID } from "./fixtures";

describe("iCloud AccountsSection", () => {
  it("offers to connect when there is no account", async () => {
    mockApi([{ path: "/icloud/accounts", body: { items: [], providers: ["icloud"] } }]);
    renderPage(<AccountsSection />);
    expect(await screen.findByText("Connect iCloud")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add iCloud account" })).toBeEnabled();
  });

  it("says what to do when the password was refused, tests an account and asks before removing", async () => {
    const refused = account({ status: "auth_error", lastErrorCode: "AUTH_FAILED" });
    const fetchMock = mockApi([
      { path: "/icloud/accounts", body: { items: [refused], providers: ["icloud"] } },
      { method: "POST", path: `/icloud/accounts/${ACCOUNT_ID}/test`, body: { caldav: { ok: true, code: null }, carddav: { ok: false, code: "TIMEOUT" } } },
      { method: "DELETE", path: `/icloud/accounts/${ACCOUNT_ID}`, status: 204, body: null },
    ]);
    renderPage(<AccountsSection />);
    const row = within(await screen.findByRole("list", { name: "iCloud calendar and contacts" })).getByRole("listitem");
    expect(row).toHaveTextContent("ana@example.com");
    expect(row).toHaveTextContent("Password refused");
    expect(row).toHaveTextContent("Update the app-specific password");
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Test ana@example.com" }));
    expect(await screen.findByText(/Contacts \(CardDAV\):/)).toBeInTheDocument();
    expect(screen.getByText("iCloud took too long to answer.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Remove ana@example.com" }));
    expect(screen.getByText(/people already imported stay in Philotes/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(true);
  });
});
