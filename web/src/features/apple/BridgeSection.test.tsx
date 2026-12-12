import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderPage } from "../../test/utils";
import { apiError, routeFetch } from "../icloud/routeFetch";
import BridgeSection from "./BridgeSection";
import { BRIDGE_URL, PASSWORD, status, syncOf, TOKEN } from "./fixtures";

const OWNER_PASSWORD = "synthetic-owner-password";
const CHALLENGE = { trustedDevices: 2, tooManyCodes: false, securityKey: false, phones: [{ id: 1, masked: "•• •••• ••42" }] };
const bodies = (fetchMock: ReturnType<typeof routeFetch>, path: string) =>
  fetchMock.mock.calls.filter(([url]) => String(url) === `/api/v1${path}`).map(([, init]) => (init?.body ? (JSON.parse(String(init.body)) as unknown) : null));
/** Everything the query and mutation caches hold, as text: a secret must not be in it. */
const cached = (queryClient: ReturnType<typeof renderPage>["queryClient"]) =>
  JSON.stringify([queryClient.getQueryCache().getAll().map((q) => q.state.data), queryClient.getMutationCache().getAll().map((m) => [m.state.variables, m.state.data])]);

describe("BridgeSection", () => {
  it("links the bridge, and the token stays in no cache and is never shown back", async () => {
    const fetchMock = routeFetch([
      { path: "/apple/status", reply: { body: status({ state: "not_linked", link: null, accountName: null }) } },
      { method: "PUT", path: "/apple/bridge", reply: { body: { url: BRIDGE_URL, updatedAt: "2027-03-01T10:00:00.000Z" } } },
    ]);
    const { queryClient } = renderPage(<BridgeSection />);
    const user = userEvent.setup();
    expect(await screen.findByText(/through the iCloud bridge, a separate program/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Link the bridge" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Bridge address"), BRIDGE_URL);
    await user.type(within(dialog).getByLabelText("Token"), TOKEN);
    // Without the owner's Philotes password nothing is sent.
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
    expect(within(dialog).getByLabelText("Your Philotes password")).toHaveAttribute("autocomplete", "off");
    await user.type(within(dialog).getByLabelText("Your Philotes password"), OWNER_PASSWORD);
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(bodies(fetchMock, "/apple/bridge")[0]).toEqual({ url: BRIDGE_URL, token: TOKEN, currentPassword: OWNER_PASSWORD });
    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toHaveLength(0));
    expect(cached(queryClient)).not.toContain(TOKEN);
    expect(cached(queryClient)).not.toContain(OWNER_PASSWORD);
  });

  it("says the Philotes password is wrong and empties that field, keeping the link text", async () => {
    routeFetch([
      { path: "/apple/status", reply: { body: status({ state: "not_linked", link: null, accountName: null }) } },
      { method: "PUT", path: "/apple/bridge", reply: apiError(400, "WRONG_PASSWORD") },
    ]);
    renderPage(<BridgeSection />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Link the bridge" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Bridge address"), BRIDGE_URL);
    await user.type(within(dialog).getByLabelText("Token"), TOKEN);
    await user.type(within(dialog).getByLabelText("Your Philotes password"), "not-the-password");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("The Philotes password is wrong.")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Your Philotes password")).toHaveValue("");
    expect(within(dialog).getByLabelText("Bridge address")).toHaveValue(BRIDGE_URL);
  });

  it("refuses a public http address before sending anything", async () => {
    const fetchMock = routeFetch([{ path: "/apple/status", reply: { body: status({ state: "not_linked", link: null, accountName: null }) } }]);
    renderPage(<BridgeSection />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Link the bridge" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Bridge address"), "http://bridge.example.com");
    await user.type(within(dialog).getByLabelText("Token"), TOKEN);
    await user.type(within(dialog).getByLabelText("Your Philotes password"), OWNER_PASSWORD);
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText(/https outside the private network/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
  });

  it("opens the link with its address and an empty token", async () => {
    routeFetch([{ path: "/apple/status", reply: { body: status() } }]);
    renderPage(<BridgeSection />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit link" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Bridge address")).toHaveValue(BRIDGE_URL);
    expect(within(dialog).getByLabelText("Token")).toHaveValue("");
  });

  it.each([
    ["unreachable", /does not answer at http:\/\/icloud-bridge:8080/, ["Try again", "Edit link"]],
    ["token_refused", /refused the token/, ["Edit link"]],
    ["owned_elsewhere", /belongs to another program/, ["Edit link"]],
    ["link_unreadable", /can no longer be read/, ["Edit link"]],
    ["signed_out", /No Apple Account signed in/, ["Sign in"]],
    ["needs_sign_in", /session expired/, ["Sign in", "Sign out"]],
    ["needs_code", /confirm this access again/, ["Sign in", "Sign out"]],
    ["away", /did not answer just now/, ["Try again", "Sign out"]],
  ] as const)("says what to do when the state is %s", async (state, text, actions) => {
    routeFetch([{ path: "/apple/status", reply: { body: status({ state, accountName: null }) } }]);
    renderPage(<BridgeSection />);
    expect(await screen.findByText(text)).toBeInTheDocument();
    for (const name of actions) expect(screen.getByRole("button", { name })).toBeInTheDocument();
  });

  it("shows the sync of each service and what waits for Apple", async () => {
    routeFetch([
      {
        path: "/apple/status",
        reply: { body: status({ sync: { reminders: syncOf({ pending: 2, refused: 1 }), notes: syncOf({ phase: "first_sync", lastOkAt: null, lastError: "paused" }) } }) },
      },
    ]);
    renderPage(<BridgeSection />);
    expect(await screen.findByText("Signed in as ana@example.com")).toBeInTheDocument();
    expect(screen.getByText(/Reminders: up to date/)).toBeInTheDocument();
    expect(screen.getByText("Notes: copying from iCloud for the first time…")).toBeInTheDocument();
    expect(screen.getByText("2 changes waiting to reach Apple")).toBeInTheDocument();
    expect(screen.getByText(/Apple refused 1 change made here/)).toBeInTheDocument();
    expect(screen.getByText(/sync is paused/)).toBeInTheDocument();
  });

  it("explains before the password field, then signs in with a code by SMS", async () => {
    const fetchMock = routeFetch([
      { path: "/apple/status", reply: { body: status({ state: "signed_out", accountName: null }) } },
      { method: "POST", path: "/apple/sign-in", reply: { body: { state: "awaiting_code", challenge: CHALLENGE } } },
      { method: "POST", path: "/apple/sign-in/resend", reply: { status: 204, body: null } },
      { method: "POST", path: "/apple/sign-in/code", reply: { body: { state: "alive" } } },
    ]);
    const { queryClient } = renderPage(<BridgeSection />);
    const user = userEvent.setup();
    const explanation = await screen.findByText(/Unlike the calendar/);
    const password = screen.getByLabelText("Apple Account password");
    expect(explanation.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/stores it nowhere/)).toBeInTheDocument();

    await user.type(screen.getByLabelText("Apple Account (e-mail)"), "ana@example.com");
    await user.type(password, PASSWORD);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Apple sent a code to 2 devices.")).toBeInTheDocument();
    expect(bodies(fetchMock, "/apple/sign-in")).toEqual([{ appleId: "ana@example.com", password: PASSWORD }]);
    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toHaveLength(0));
    expect(cached(queryClient)).not.toContain(PASSWORD);
    expect(screen.queryByLabelText("Apple Account password")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "SMS to •• •••• ••42" }));
    expect(await screen.findByText("Apple sent a code by SMS to •• •••• ••42.")).toBeInTheDocument();
    expect(bodies(fetchMock, "/apple/sign-in/resend")).toEqual([{ phoneId: 1 }]);
    await user.type(screen.getByLabelText("6-digit code"), "123456");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(bodies(fetchMock, "/apple/sign-in/code")).toEqual([{ code: "123456", phoneId: 1 }]));
    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toHaveLength(0));
    expect(cached(queryClient)).not.toContain("123456");
  });

  it("starts the code step clean, and keeps the browser from offering to save the Apple password", async () => {
    routeFetch([
      { path: "/apple/status", reply: { body: status({ state: "signed_out", accountName: null }) } },
      { method: "POST", path: "/apple/sign-in", reply: { body: { state: "awaiting_code", challenge: CHALLENGE } } },
    ]);
    renderPage(<BridgeSection />);
    const user = userEvent.setup();
    const email = await screen.findByLabelText("Apple Account (e-mail)");
    expect(email).toHaveAttribute("autocomplete", "off");
    expect(screen.getByLabelText("Apple Account password")).toHaveAttribute("autocomplete", "off");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Enter your Apple Account e-mail.")).toBeInTheDocument();
    await user.type(email, "ana@example.com");
    await user.type(screen.getByLabelText("Apple Account password"), PASSWORD);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    const code = await screen.findByLabelText("6-digit code");
    expect(code).toHaveAttribute("autocomplete", "one-time-code");
    expect(code).toHaveAttribute("aria-invalid", "false");
    expect(screen.queryByText("Enter the 6 digits.")).not.toBeInTheDocument();
  });

  it("offers no step form once the code was accepted, while the status catches up", async () => {
    // The status keeps saying "awaiting_code" (a slow refetch): the old form must not come back.
    routeFetch([
      { path: "/apple/status", reply: { body: status({ state: "awaiting_code", accountName: null }) } },
      { method: "POST", path: "/apple/sign-in/code", reply: { body: { state: "alive" } } },
    ]);
    renderPage(<BridgeSection />);
    const user = userEvent.setup();
    fireEvent.change(await screen.findByLabelText("6-digit code"), { target: { value: "123456" } });
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.queryByLabelText("6-digit code")).not.toBeInTheDocument());
    expect(screen.queryByLabelText("Apple Account password")).not.toBeInTheDocument();
  });

  it("keeps the code form after a wrong code, with the field emptied, and sends again to the devices", async () => {
    const fetchMock = routeFetch([
      { path: "/apple/status", reply: { body: status({ state: "awaiting_code", accountName: null }) } },
      { method: "POST", path: "/apple/sign-in/code", reply: apiError(400, "APPLE_BAD_CODE") },
      { method: "POST", path: "/apple/sign-in/resend", reply: { status: 204, body: null } },
    ]);
    renderPage(<BridgeSection />);
    const user = userEvent.setup();
    // After a reload the challenge is unknown: one device, no phones.
    expect(await screen.findByText("Apple sent a code to 1 device.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^SMS to/ })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("6-digit code"), "000000");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("That code is wrong. Type it again.")).toBeInTheDocument();
    expect(screen.getByLabelText("6-digit code")).toHaveValue("");
    expect(bodies(fetchMock, "/apple/sign-in/code")).toEqual([{ code: "000000" }]);
    await user.click(screen.getByRole("button", { name: "Send again to my devices" }));
    expect(await screen.findByText("Sent again to your devices.")).toBeInTheDocument();
    expect(bodies(fetchMock, "/apple/sign-in/resend")).toEqual([{}]);
    await user.click(screen.getByRole("button", { name: "Start again" }));
    expect(await screen.findByLabelText("Apple Account password")).toBeInTheDocument();
  });

  it("goes back to the sign-in form when the pending sign-in expired", async () => {
    routeFetch([
      { path: "/apple/status", reply: { body: status({ state: "awaiting_code", accountName: null }) } },
      { method: "POST", path: "/apple/sign-in/code", reply: apiError(409, "APPLE_NO_SIGN_IN") },
    ]);
    renderPage(<BridgeSection />);
    const user = userEvent.setup();
    fireEvent.change(await screen.findByLabelText("6-digit code"), { target: { value: "123456" } });
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByLabelText("Apple Account password")).toBeInTheDocument();
    expect(screen.getByText("This sign-in expired. Start again.")).toBeInTheDocument();
  });

  it("asks before signing out, warning about changes that have not reached Apple", async () => {
    const fetchMock = routeFetch([
      { path: "/apple/status", reply: { body: status({ sync: { reminders: syncOf({ pending: 3 }), notes: syncOf({}) } }) } },
      { method: "POST", path: "/apple/sign-out", reply: { status: 204, body: null } },
    ]);
    renderPage(<BridgeSection />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Nothing is deleted on your devices or in iCloud/)).toBeInTheDocument();
    expect(within(dialog).getByText(/3 changes made here have not reached Apple yet and will be lost/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith("/sign-out") && init?.method === "POST")).toBe(true));
  });

  it("asks before removing the link", async () => {
    const fetchMock = routeFetch([
      { path: "/apple/status", reply: { body: status() } },
      { method: "DELETE", path: "/apple/bridge", reply: { status: 204, body: null } },
    ]);
    renderPage(<BridgeSection />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Remove link" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/The bridge stays signed in to Apple/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: "Remove link" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(true));
  });
});
