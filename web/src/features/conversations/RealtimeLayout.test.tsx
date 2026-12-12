import { cleanup, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import RealtimeLayout from "./RealtimeLayout";

describe("RealtimeLayout", () => {
  it("puts the unread total in the title and takes it away when signed out", async () => {
    mockApi([{ path: "/conversations/unread", body: { items: [{ unreadCount: 2 }, { unreadCount: 1 }] } }]);
    renderPage(<RealtimeLayout />);
    await waitFor(() => expect(document.title).toBe("(3) Philotes"));
    cleanup();
    expect(document.title).toBe("Philotes");
  });
});
