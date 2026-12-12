import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import PersonPage from "./PersonPage";

vi.mock("../relationships/PersonSection", () => ({ default: ({ personId }: { personId: string }) => <p>relationships:{personId}</p> }));
vi.mock("../dates/PersonSection", () => ({ default: ({ personId }: { personId: string }) => <p>dates:{personId}</p> }));
vi.mock("../journal/PersonSection", () => ({ default: ({ personId }: { personId: string }) => <p>journal:{personId}</p> }));
vi.mock("../conversations/PersonSection", () => ({ default: ({ personId }: { personId: string }) => <p>conversations:{personId}</p> }));

const ID = "01900000-0000-7000-8000-0000000000aa";
const ROUTE = "/people/:id";
const person = {
  id: ID,
  firstName: "Ana",
  lastName: "Example",
  nickname: "Aninha",
  displayName: "Ana Example",
  pronouns: "she/her",
  howWeMet: "At school",
  notes: null,
  favorite: false,
  keepInTouchDays: 30,
  lastContactAt: null,
  contactPoints: [
    { id: "c1", kind: "phone", label: "Mobile", value: "+1 555 0100", details: null, isPrimary: true, position: 0 },
    { id: "c2", kind: "email", label: null, value: "ana@example.com", details: null, isPrimary: false, position: 1 },
    { id: "c3", kind: "url", label: null, value: "javascript:alert(1)", details: null, isPrimary: false, position: 2 },
  ],
  fields: [{ id: "f1", label: "Company", value: "Example Inc.", position: 0 }],
  groups: [{ id: "g1", name: "Family", color: null }],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("PersonPage", () => {
  it("shows the person, their details and the other features' sections in order", async () => {
    mockApi([{ path: `/people/${ID}`, body: person }]);
    renderPage(<PersonPage />, ROUTE, `/people/${ID}`);
    expect(await screen.findByRole("heading", { level: 1, name: "Ana Example" })).toBeInTheDocument();
    expect(screen.getByText("Aninha · she/her")).toBeInTheDocument();
    expect(screen.getByText("Keep in touch every 30 days")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "+1 555 0100" })).toHaveAttribute("href", "tel:+15550100");
    expect(screen.getByRole("link", { name: "ana@example.com" })).toHaveAttribute("href", "mailto:ana@example.com");
    expect(screen.queryByRole("link", { name: "javascript:alert(1)" })).not.toBeInTheDocument();
    expect(screen.getByText("Example Inc.")).toBeInTheDocument();
    expect(screen.getByText("At school")).toBeInTheDocument();

    const sections = screen.getAllByText(/^(relationships|dates|journal|conversations):/).map((el) => el.textContent);
    expect(sections).toEqual([`relationships:${ID}`, `dates:${ID}`, `journal:${ID}`, `conversations:${ID}`]);
  });

  it("marks as contacted and moves the person to the trash", async () => {
    const fetchMock = mockApi([
      { path: `/people/${ID}`, body: person },
      { method: "POST", path: `/people/${ID}/contacted`, body: { ...person, lastContactAt: "2026-12-11T10:00:00.000Z" } },
      { method: "DELETE", path: `/people/${ID}`, status: 204 },
    ]);
    renderPage(<PersonPage />, ROUTE, `/people/${ID}`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Mark as contacted today" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/contacted"))).toBe(true));

    await user.click(screen.getByRole("button", { name: "Move to trash" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Move to trash" }));
    expect(await screen.findByText("navigated:/people")).toBeInTheDocument();
  });

  it("shows not found for an unknown or trashed person", async () => {
    mockApi([]);
    renderPage(<PersonPage />, ROUTE, `/people/${ID}`);
    expect(await screen.findByText("Person not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to people" })).toHaveAttribute("href", "/people");
  });
});
