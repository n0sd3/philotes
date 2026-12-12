import type { ConnectionList, ConnectionLogin, ConnectionLoginStep } from "@philotes/shared";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import ConnectionsPage from "./ConnectionsPage";
import { LoginDialog } from "./LoginDialog";

const ID = "01900000-0000-7000-8000-0000000000b1";
const flows = [
  { id: "cookies", name: "Cookies", description: "Log in with browser cookies" },
  { id: "password", name: "Password", description: null },
];

const caps = { media: true, reactions: true, edit: false, delete: true, typing: false, readReceipts: true, pairing: ["login" as const] };
const base = { id: ID, channel: "instagram", name: "Insta", statusDetail: null, enabled: true, config: {}, selfExternalId: null, hasSecret: true, available: true, createdAt: "2027-03-01T10:00:00.000Z", updatedAt: "2027-03-01T10:00:00.000Z" };
const list = (status: "pairing" | "connected"): ConnectionList => ({
  items: [{ ...base, status }],
  channels: [{ channel: "instagram", capabilities: caps }],
});
const login = (step: ConnectionLoginStep | null): ConnectionLogin => ({ flows, step });

function setup(step: ConnectionLoginStep | null, extra: Parameters<typeof mockApi>[0] = []) {
  const routes = [
    { path: "/connections", body: list("pairing") },
    { path: `/connections/${ID}/login`, body: login(step) },
    ...extra,
  ];
  const fetchMock = mockApi(routes);
  const page = renderPage(<LoginDialog connectionId={ID} channel="instagram" onClose={() => {}} />);
  const answer = async (next: ConnectionLoginStep | null) => {
    routes[1]!.body = login(next);
    // The server publishes a connection event; the screen refetches by itself.
    await act(() => page.queryClient.invalidateQueries({ queryKey: ["connections"] }));
  };
  const posted = (path: string) => fetchMock.mock.calls.filter(([url, init]) => String(url) === `/api/v1${path}` && init?.method === "POST").map(([, init]) => JSON.parse(String(init!.body)) as unknown);
  // What the server will answer to the next GET, without telling the screen.
  const serverMoves = (next: ConnectionLoginStep | null) => void (routes[1]!.body = login(next));
  return { fetchMock, answer, posted, serverMoves, ...page };
}

describe("LoginDialog", () => {
  it("offers each flow with the warning about unofficial clients, and starts the chosen one", async () => {
    const { posted } = setup(null, [{ method: "POST", path: `/connections/${ID}/login`, body: login({ type: "display", stepId: "w1", instructions: null, display: "nothing", data: null }) }]);
    expect(await screen.findByText(/limit or suspend the account/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Cookies/ }));
    expect(posted(`/connections/${ID}/login`)).toEqual([{ flowId: "cookies" }]);
    expect(await screen.findByText("Waiting for the network…")).toBeInTheDocument();
  });

  it("asks for typed fields by kind and sends them with the step id", async () => {
    const step: ConnectionLoginStep = {
      type: "fields",
      stepId: "s1",
      instructions: "Type your details",
      fields: [
        { id: "user", name: "User name", type: "text", description: null, options: [] },
        { id: "pw", name: "Secret word", type: "password", description: "Not stored", options: [] },
        { id: "kind", name: "Kind", type: "select", description: null, options: ["a", "b"] },
      ],
    };
    const { posted, serverMoves } = setup(step, [{ method: "POST", path: `/connections/${ID}/login/step`, body: login({ type: "done", account: "someone" }) }]);
    const secret = await screen.findByLabelText("Secret word");
    expect(secret).toHaveAttribute("type", "password");
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect((await screen.findAllByText("Required")).length).toBeGreaterThan(0);
    expect(posted(`/connections/${ID}/login/step`)).toEqual([]);
    await userEvent.type(screen.getByLabelText("User name"), "someone");
    await userEvent.type(secret, "pw1");
    await userEvent.click(screen.getByRole("combobox", { name: "Kind" }));
    await userEvent.click(screen.getByRole("option", { name: "b" }));
    serverMoves({ type: "done", account: "someone" });
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(posted(`/connections/${ID}/login/step`)).toEqual([{ stepId: "s1", values: { user: "someone", pw: "pw1", kind: "b" } }]));
    expect(await screen.findByText(/Logged in as someone/)).toBeInTheDocument();
  });

  describe("cookies", () => {
    const step: ConnectionLoginStep = {
      type: "cookies",
      stepId: "c1",
      instructions: null,
      url: "https://www.example.com/",
      domain: "example.com",
      fields: [
        { id: "sessionid", required: true },
        { id: "csrftoken", required: true },
      ],
    };

    it("sends only the declared cookies from a pasted cURL, hides the paste and clears it after sending", async () => {
      const { posted } = setup(step, [{ method: "POST", path: `/connections/${ID}/login/step`, body: login({ type: "done", account: null }) }]);
      const field = await screen.findByLabelText("Cookies");
      await userEvent.click(field);
      await userEvent.paste("curl 'https://example.com' -H 'user-agent: x' -b 'sessionid=abc; csrftoken=xyz; other=1'");
      expect(screen.getByText("Found: sessionid, csrftoken")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Continue" }));
      await waitFor(() => expect(posted(`/connections/${ID}/login/step`)).toEqual([{ stepId: "c1", values: { sessionid: "abc", csrftoken: "xyz" } }]));
      expect(JSON.stringify(localStorage) + JSON.stringify(sessionStorage)).not.toContain("abc");
    });

    it("does not send when a required cookie is missing, naming only the cookie", async () => {
      const { posted } = setup(step);
      await userEvent.click(await screen.findByLabelText("Cookies"));
      await userEvent.paste("sessionid=secret-value-1");
      await userEvent.click(screen.getByRole("button", { name: "Continue" }));
      expect(await screen.findByText("Missing: csrftoken")).toBeInTheDocument();
      expect(screen.queryByText(/secret-value-1/, { ignore: "textarea" })).not.toBeInTheDocument();
      expect(posted(`/connections/${ID}/login/step`)).toEqual([]);
    });

    it("refuses one value copied into every cookie", async () => {
      const { posted } = setup(step);
      await userEvent.click(await screen.findByLabelText("Cookies"));
      await userEvent.paste("sessionid=same; csrftoken=same");
      await userEvent.click(screen.getByRole("button", { name: "Continue" }));
      expect(await screen.findByText(/same value/)).toBeInTheDocument();
      expect(posted(`/connections/${ID}/login/step`)).toEqual([]);
    });
  });

  it("shows the QR, renews it from the event stream and ends on success", async () => {
    const qr = (n: number): ConnectionLoginStep => ({ type: "display", stepId: `qr-${n}`, instructions: null, display: "qr", data: `qr-text-${n}` });
    const { answer } = setup(qr(1));
    const first = (await screen.findByTitle("Login QR code")).closest("svg")!.innerHTML;
    expect(screen.getByText(/The code renews itself/)).toBeInTheDocument();
    await answer(qr(2));
    await waitFor(() => expect(screen.getByTitle("Login QR code").closest("svg")!.innerHTML).not.toBe(first));
    await answer({ type: "done", account: "someone" });
    expect(await screen.findByText(/Logged in as someone/)).toBeInTheDocument();
    expect(screen.queryByTitle("Login QR code")).not.toBeInTheDocument();
  });

  it("shows a code large, and an error with its reason and a way back", async () => {
    const { answer, fetchMock } = setup({ type: "display", stepId: "d1", instructions: "Approve on your phone", display: "code", data: "AB-12" }, [{ method: "DELETE", path: `/connections/${ID}/login`, body: null, status: 204 }]);
    expect(await screen.findByLabelText("Login code")).toHaveTextContent("AB-12");
    expect(screen.getByText("Approve on your phone")).toBeInTheDocument();
    await answer({ type: "error", reason: "400 M_BAD" });
    expect(await screen.findByText("The login did not work.")).toBeInTheDocument();
    expect(screen.getByText("400 M_BAD")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url) === `/api/v1/connections/${ID}/login` && init?.method === "DELETE")).toBe(true));
  });

  it("says when the connection is not running", async () => {
    mockApi([
      { path: "/connections", body: list("pairing") },
      { path: `/connections/${ID}/login`, status: 409, body: { error: { code: "CONNECTION_NOT_RUNNING", message: "x" } } },
    ]);
    renderPage(<LoginDialog connectionId={ID} channel="instagram" onClose={() => {}} />);
    expect(await screen.findByText("Start the connection first.")).toBeInTheDocument();
  });

  it("goes back to the flows when a step is refused by the network", async () => {
    const step: ConnectionLoginStep = { type: "fields", stepId: "s1", instructions: null, fields: [{ id: "code", name: "Code", type: "code", description: null, options: [] }] };
    const { fetchMock, answer } = setup(step, [
      { method: "POST", path: `/connections/${ID}/login/step`, status: 502, body: { error: { code: "CHANNEL_REFUSED", message: "x" } } },
      { method: "DELETE", path: `/connections/${ID}/login`, body: null, status: 204 },
    ]);
    await userEvent.type(await screen.findByLabelText("Code"), "123456");
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("The channel refused the action.")).toBeInTheDocument();
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(true));
    await answer(null);
    expect(await screen.findByRole("button", { name: /Cookies/ })).toBeInTheDocument();
  });
});

describe("Matrix channels in the connections page", () => {
  const unavailable = (reason: "matrix_not_configured" | "bridge_not_configured") => ({ channel: "discord", capabilities: { ...caps, pairing: ["login" as const] }, available: false, unavailableReason: reason });

  it("lists unavailable channels disabled, with the hint", async () => {
    mockApi([{ path: "/connections", body: { items: [], channels: [{ channel: "demo", capabilities: { ...caps, pairing: [] } }, unavailable("matrix_not_configured")] } }]);
    renderPage(<ConnectionsPage />, "/connections");
    await userEvent.click(await screen.findByRole("button", { name: "Add connection" }));
    await userEvent.click(screen.getByRole("combobox", { name: "Channel" }));
    const option = screen.getByRole("option", { name: /Discord/ });
    expect(option).toHaveAttribute("aria-disabled", "true");
    expect(within(option).getByText(/README, section “Instagram, Messenger, Discord e Telegram”/)).toBeInTheDocument();
  });

  it("cannot add a connection when no channel is available", async () => {
    mockApi([{ path: "/connections", body: { items: [], channels: [unavailable("bridge_not_configured")] } }]);
    renderPage(<ConnectionsPage />, "/connections");
    expect(await screen.findByText("Channels appear here when their connector is installed on the server.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add connection" })).toBeDisabled();
  });

  it("opens the login from the pair button of a bridge connection", async () => {
    mockApi([
      { path: "/connections", body: list("pairing") },
      { path: `/connections/${ID}/login`, body: login(null) },
    ]);
    renderPage(<ConnectionsPage />, "/connections");
    await userEvent.click(await screen.findByRole("button", { name: "Pair Insta" }));
    expect(await screen.findByRole("button", { name: /Cookies/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Log in: Insta" })).toBeInTheDocument();
  });
});
