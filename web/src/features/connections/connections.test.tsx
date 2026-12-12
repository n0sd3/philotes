import type { Connection, ConnectionDetail, ConnectionList } from "@philotes/shared";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import ConnectionsPage from "./ConnectionsPage";
import { PairingDialog } from "./PairingDialog";

const ID = "01900000-0000-7000-8000-0000000000a1";

function connection(over: Partial<Connection> = {}): Connection {
  return {
    id: ID,
    channel: "whatsapp",
    name: "Personal phone",
    status: "disconnected",
    statusDetail: null,
    enabled: false,
    config: {},
    selfExternalId: null,
    hasSecret: false,
    available: true,
    createdAt: "2027-03-01T10:00:00.000Z",
    updatedAt: "2027-03-01T10:00:00.000Z",
    ...over,
  };
}

const detail = (over: Partial<ConnectionDetail> = {}): ConnectionDetail => ({ ...connection(), qr: null, ...over });

describe("PairingDialog", () => {
  it("shows the QR code while pairing", async () => {
    mockApi([{ path: `/connections/${ID}`, body: detail({ status: "pairing", enabled: true, qr: "2@abc,def" }) }]);
    renderPage(<PairingDialog connectionId={ID} pairing={["qr", "code"]} onClose={() => {}} />);
    expect(await screen.findByTitle("Pairing QR code")).toBeInTheDocument();
    expect(screen.getByText("Waiting for pairing")).toBeInTheDocument();
  });

  it("waits for the QR code, then pairs by phone number with a code", async () => {
    const fetchMock = mockApi([
      { path: `/connections/${ID}`, body: detail({ status: "connecting", enabled: true }) },
      { method: "POST", path: `/connections/${ID}/pairing-code`, body: { code: "ABCD-1234" } },
    ]);
    renderPage(<PairingDialog connectionId={ID} pairing={["qr", "code"]} onClose={() => {}} />);
    expect(await screen.findByText("Waiting for the QR code…")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "Phone number" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Phone number" }), "+55 11 90000-0001");
    await userEvent.click(screen.getByRole("button", { name: "Get the code" }));
    expect(await screen.findByText("ABCD-1234")).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({ phone: "+55 11 90000-0001" });
  });

  it("says when it is connected", async () => {
    mockApi([{ path: `/connections/${ID}`, body: detail({ status: "connected", enabled: true, hasSecret: true }) }]);
    renderPage(<PairingDialog connectionId={ID} pairing={["qr"]} onClose={() => {}} />);
    expect(await screen.findByText("Connected. You can close this window.")).toBeInTheDocument();
  });

  it("offers to start again after an error", async () => {
    mockApi([{ path: `/connections/${ID}`, body: detail({ status: "error", statusDetail: "Pairing timed out" }) }]);
    renderPage(<PairingDialog connectionId={ID} pairing={["qr"]} onClose={() => {}} />);
    expect(await screen.findByText("Pairing timed out")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start again" })).toBeInTheDocument();
  });
});

describe("ConnectionsPage", () => {
  const list: ConnectionList = {
    items: [connection(), connection({ id: "01900000-0000-7000-8000-0000000000a2", channel: "demo", name: "Demo", status: "connected", enabled: true })],
    channels: [
      { channel: "whatsapp", capabilities: { media: true, reactions: true, edit: true, delete: true, typing: true, readReceipts: true, pairing: ["qr", "code"] } },
      { channel: "demo", capabilities: { media: true, reactions: true, edit: true, delete: true, typing: false, readReceipts: false, pairing: [] } },
    ],
  };

  it("lists connections with status and the actions each allows", async () => {
    mockApi([{ path: "/connections", body: list }, { path: "/mail/accounts", body: { items: [], providers: ["icloud", "gmail"] } }]);
    renderPage(<ConnectionsPage />, "/connections");
    const rows = within(await screen.findByRole("list", { name: "Connections" })).getAllByRole("listitem");
    expect(within(rows[0]!).getByText("Disconnected")).toBeInTheDocument();
    expect(within(rows[0]!).getByRole("button", { name: "Pair Personal phone" })).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Connected")).toBeInTheDocument();
    expect(within(rows[1]!).getByRole("button", { name: "Stop Demo" })).toBeInTheDocument();
    expect(within(rows[1]!).getByRole("button", { name: "Disconnect Demo" })).toBeInTheDocument();
  });

  it("asks before deleting, saying the conversations go with it", async () => {
    mockApi([{ path: "/connections", body: list }, { path: "/mail/accounts", body: { items: [], providers: ["icloud", "gmail"] } }]);
    renderPage(<ConnectionsPage />, "/connections");
    await userEvent.click(await screen.findByRole("button", { name: "Delete Demo" }));
    expect(screen.getByText(/conversations, messages and files are deleted/)).toBeInTheDocument();
  });

  it("explains that channels come from installed connectors", async () => {
    mockApi([{ path: "/connections", body: { items: [], channels: [] } }, { path: "/mail/accounts", body: { items: [], providers: ["icloud", "gmail"] } }]);
    renderPage(<ConnectionsPage />, "/connections");
    expect(await screen.findByText("Channels appear here when their connector is installed on the server.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add connection" })).toBeDisabled();
  });
});
