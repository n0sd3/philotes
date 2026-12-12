import type { ConnectionList } from "@philotes/shared";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import { NewConversationDialog } from "./NewConversationDialog";

const ID = "01900000-0000-7000-8000-0000000000c1";
const caps = { media: true, reactions: true, edit: false, delete: true, typing: false, readReceipts: true, pairing: ["login" as const] };
const connections: ConnectionList = {
  items: [{ id: ID, channel: "instagram", name: "Insta", status: "connected", statusDetail: null, enabled: true, config: {}, selfExternalId: null, hasSecret: true, available: true, createdAt: "2027-03-01T10:00:00.000Z", updatedAt: "2027-03-01T10:00:00.000Z" }],
  channels: [{ channel: "instagram", capabilities: caps, userSearch: true }],
};

describe("NewConversationDialog on a channel with user search", () => {
  it("searches the network and starts with the address of the user found", async () => {
    const fetchMock = mockApi([
      { path: "/connections", body: connections },
      { path: `/connections/${ID}/users?q=ana`, body: { items: [{ address: "@instagram_100:philotes.test", displayName: "Ana Example", handle: "ana.example", phone: null }] } },
      { method: "POST", path: "/conversations/start", body: { id: "01900000-0000-7000-8000-0000000000d1" } },
    ]);
    renderPage(<NewConversationDialog onClose={() => {}} />);
    await userEvent.click(await screen.findByRole("radio", { name: "A user" }));
    await userEvent.type(screen.getByRole("combobox", { name: "Search the network" }), "ana");
    const option = await screen.findByRole("option", { name: /Ana Example/ });
    expect(option).toHaveTextContent("@ana.example");
    await userEvent.click(option);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => {
      const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
      expect(JSON.parse(String(post![1]!.body))).toEqual({ connectionId: ID, address: "@instagram_100:philotes.test" });
    });
  });
});
