import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { draftOf, saveDraft } from "../features/conversations/drafts";
import { mockApi, renderPage } from "../test/utils";
import { AccountMenu } from "./AccountMenu";

const ME = { id: "01900000-0000-7000-8000-000000000001", displayName: "Ana Exemplo", locale: "en", theme: "system", timezone: "UTC" };

describe("AccountMenu", () => {
  it("shows who is signed in as readable text, not as a faded disabled item", async () => {
    const email = "very.long.name.for.testing@subdomain.example.com";
    mockApi([{ path: "/auth/me", body: { ...ME, email } }]);
    renderPage(<AccountMenu />);
    await userEvent.click(screen.getByRole("button", { name: "Account" }));
    expect(await screen.findByText(email)).toBeInTheDocument();
    expect(screen.getByText("Ana Exemplo")).toBeInTheDocument();
    expect(screen.getByRole("menu").querySelector('[aria-disabled="true"], .Mui-disabled')).toBeNull();
  });

  it("signing out forgets unsent texts and drafts (a shared computer keeps nothing)", async () => {
    const conversationId = "01900000-0000-7000-8000-0000000000c1";
    localStorage.setItem("ph.outbox", JSON.stringify([{ clientId: "c1", conversationId, createdAt: new Date().toISOString(), body: "Segredo", state: "failed" }]));
    saveDraft(conversationId, "rascunho");
    mockApi([
      { path: "/auth/me", body: { ...ME, email: "ana@example.com" } },
      { method: "POST", path: "/auth/logout", status: 204 },
    ]);
    renderPage(<AccountMenu />);
    await userEvent.click(screen.getByRole("button", { name: "Account" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    await waitFor(() => expect(localStorage.getItem("ph.outbox")).toBeNull());
    expect(draftOf(conversationId)).toBe("");
  });
});
