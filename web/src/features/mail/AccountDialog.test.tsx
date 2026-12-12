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

describe("AccountDialog", () => {
  it("tests and saves the account, and the password stays in no cache, no storage and no field after", async () => {
    const fetchMock = mockApi([{ method: "POST", path: "/mail/accounts", status: 201, body: account() }, { path: "/mail/accounts", body: { items: [account()], providers: ["icloud"] } }]);
    const onClose = vi.fn();
    const { queryClient } = renderPage(<AccountDialog mode="add" providers={["icloud", "gmail"]} onClose={onClose} />);
    await userEvent.click(screen.getByRole("radio", { name: "Gmail" }));
    await userEvent.type(screen.getByRole("textbox", { name: "E-mail address" }), "Me@Example.com");
    const field = screen.getByLabelText("App password");
    expect(field).toHaveAttribute("type", "password");
    expect(field).toHaveAttribute("autocomplete", "new-password");
    await userEvent.type(field, SECRET);
    await userEvent.click(screen.getByRole("button", { name: "Test and save" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({ provider: "gmail", address: "Me@Example.com", password: SECRET });
    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toEqual([]));
    expect(caches(queryClient)).not.toContain(SECRET);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(SECRET);
  });

  it("shows one line per service when the provider refuses the login, and never the password", async () => {
    const test = { imap: { ok: false, code: "AUTH_FAILED", hint: "icloud_use_app_specific_password" }, smtp: { ok: true, code: null, hint: null } };
    mockApi([{ method: "POST", path: "/mail/accounts", status: 400, body: { error: { code: "MAIL_LOGIN_FAILED", message: "x", details: { test } } } }]);
    const { queryClient } = renderPage(<AccountDialog mode="add" providers={["icloud"]} onClose={() => {}} />);
    await userEvent.type(screen.getByRole("textbox", { name: "E-mail address" }), "me@icloud.com");
    await userEvent.type(screen.getByLabelText("App password"), SECRET);
    await userEvent.click(screen.getByRole("button", { name: "Test and save" }));
    expect((await screen.findByText(/Receiving \(IMAP\):/)).parentElement).toHaveTextContent("The password was refused. iCloud needs an app-specific password");
    expect(screen.getByText(/Sending \(SMTP\):/).parentElement).toHaveTextContent("works");
    expect(caches(queryClient)).not.toContain(SECRET);
  });

  it("asks for the address and the password before testing anything", async () => {
    const fetchMock = mockApi([]);
    renderPage(<AccountDialog mode="add" providers={["icloud"]} onClose={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Test and save" }));
    expect(await screen.findByText("Enter a valid e-mail address.")).toBeInTheDocument();
    expect(screen.getByText("Enter the app password.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("updates only the password of an existing account, never prefilled, with the provider's help", async () => {
    const fetchMock = mockApi([{ method: "PATCH", path: `/mail/accounts/${ACCOUNT_ID}`, body: account() }]);
    renderPage(<AccountDialog mode="password" account={account()} onClose={() => {}} />);
    expect(screen.queryByRole("textbox", { name: "E-mail address" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("App password")).toHaveValue("");
    expect(screen.getByRole("link", { name: "How to create an app-specific password" })).toHaveAttribute("href", "https://support.apple.com/en-us/102654");
    await userEvent.type(screen.getByLabelText("App password"), SECRET);
    await userEvent.click(screen.getByRole("button", { name: "Test and save" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(true));
    expect(JSON.parse(String(fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH")![1]!.body))).toEqual({ password: SECRET });
  });
});
