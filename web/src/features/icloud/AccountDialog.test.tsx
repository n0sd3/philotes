import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import { AccountDialog } from "./AccountDialog";
import { account, ACCOUNT_ID } from "./fixtures";

const SECRET = "abcd-efgh-ijkl-mnop";

/** Everything the app keeps in memory for later: queries and mutations. */
const caches = (client: ReturnType<typeof renderPage>["queryClient"]) =>
  JSON.stringify([client.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data, q.state.error]), client.getMutationCache().getAll().map((m) => m.state)]);

describe("iCloud AccountDialog", () => {
  it("tests and saves the account, and the password stays in no cache, no storage and no field after", async () => {
    const fetchMock = mockApi([{ method: "POST", path: "/icloud/accounts", status: 201, body: account() }, { path: "/icloud/accounts", body: { items: [account()], providers: ["icloud"] } }]);
    const onClose = vi.fn();
    const { queryClient } = renderPage(<AccountDialog mode="add" providers={["icloud"]} onClose={onClose} />);
    await userEvent.type(screen.getByRole("textbox", { name: "Apple Account e-mail" }), "Ana@Example.com");
    const field = screen.getByLabelText("App-specific password");
    expect(field).toHaveAttribute("type", "password");
    expect(field).toHaveAttribute("autocomplete", "new-password");
    await userEvent.type(field, SECRET);
    await userEvent.click(screen.getByRole("button", { name: "Test and save" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({ provider: "icloud", appleId: "Ana@Example.com", password: SECRET });
    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toEqual([]));
    expect(caches(queryClient)).not.toContain(SECRET);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(SECRET);
  });

  it("shows one line per service when iCloud refuses the login, and never the password", async () => {
    const test = { caldav: { ok: false, code: "AUTH_FAILED" }, carddav: { ok: true, code: null } };
    mockApi([{ method: "POST", path: "/icloud/accounts", status: 400, body: { error: { code: "ICLOUD_LOGIN_FAILED", message: "x", details: { test } } } }]);
    const { queryClient } = renderPage(<AccountDialog mode="add" providers={["icloud"]} onClose={() => {}} />);
    await userEvent.type(screen.getByRole("textbox", { name: "Apple Account e-mail" }), "ana@example.com");
    await userEvent.type(screen.getByLabelText("App-specific password"), SECRET);
    await userEvent.click(screen.getByRole("button", { name: "Test and save" }));
    expect((await screen.findByText(/Calendar \(CalDAV\):/)).parentElement).toHaveTextContent("The password was refused");
    expect(screen.getByText(/Contacts \(CardDAV\):/).parentElement).toHaveTextContent("works");
    expect(caches(queryClient)).not.toContain(SECRET);
  });

  it("asks for the Apple ID and the password before testing anything", async () => {
    const fetchMock = mockApi([]);
    renderPage(<AccountDialog mode="add" providers={["icloud"]} onClose={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Test and save" }));
    expect(await screen.findByText("Enter a valid e-mail address.")).toBeInTheDocument();
    expect(screen.getByText("Enter the app-specific password.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("updates only the password of an existing account, never prefilled, with the help text", async () => {
    const fetchMock = mockApi([{ method: "PATCH", path: `/icloud/accounts/${ACCOUNT_ID}`, body: account() }]);
    renderPage(<AccountDialog mode="password" account={account()} onClose={() => {}} />);
    expect(screen.queryByRole("textbox", { name: "Apple Account e-mail" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("App-specific password")).toHaveValue("");
    expect(screen.getByRole("link", { name: "How to create an app-specific password" })).toHaveAttribute("href", "https://support.apple.com/en-us/102654");
    expect(screen.getByText(/only reads the contacts/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("App-specific password"), SECRET);
    await userEvent.click(screen.getByRole("button", { name: "Test and save" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(true));
    expect(JSON.parse(String(fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH")![1]!.body))).toEqual({ password: SECRET });
  });
});
