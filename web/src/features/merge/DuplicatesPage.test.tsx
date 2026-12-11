import type { Person } from "@philotes/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import DuplicatesPage from "./DuplicatesPage";

const A = "01900000-0000-7000-8000-0000000000a1";
const B = "01900000-0000-7000-8000-0000000000b2";

const summary = (id: string, displayName: string, primaryEmail: string | null) => ({
  id,
  displayName,
  nickname: null,
  favorite: false,
  primaryPhone: null,
  primaryEmail,
  groups: [],
  lastContactAt: null,
  keepInTouchDays: null,
});

const person = (id: string, over: Partial<Person>): Person => ({
  id,
  firstName: null,
  lastName: null,
  nickname: null,
  displayName: "Ana Example",
  pronouns: null,
  howWeMet: null,
  notes: null,
  favorite: false,
  keepInTouchDays: null,
  lastContactAt: null,
  contactPoints: [],
  fields: [],
  groups: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

const anaA = person(A, { firstName: "Ana", displayName: "Ana Example" });
const anaB = person(B, { firstName: "Anna", displayName: "Anna Example" });
const pair = { a: summary(A, "Ana Example", "ana@example.com"), b: summary(B, "Anna Example", "ana@example.com"), reason: "email" };
const DUPLICATES = "/duplicates?limit=50&offset=0";

describe("DuplicatesPage", () => {
  it("lists suggested pairs with the reason", async () => {
    mockApi([{ path: DUPLICATES, body: { items: [pair], total: 1 } }]);
    renderPage(<DuplicatesPage />, "/duplicates");
    const list = await screen.findByRole("list", { name: "Suggested duplicates" });
    expect(within(list).getByText("Same e-mail")).toBeInTheDocument();
    expect(within(list).getByText("Ana Example · ana@example.com")).toBeInTheDocument();
    expect(within(list).getByText("Anna Example · ana@example.com")).toBeInTheDocument();
  });

  it("shows the empty state and the error state", async () => {
    mockApi([{ path: DUPLICATES, body: { items: [], total: 0 } }]);
    renderPage(<DuplicatesPage />, "/duplicates");
    expect(await screen.findByText("No duplicates found")).toBeInTheDocument();
  });

  it("shows an error with retry when the list cannot load", async () => {
    mockApi([{ path: DUPLICATES, status: 500, body: { error: { code: "INTERNAL_ERROR", message: "x" } } }]);
    renderPage(<DuplicatesPage />, "/duplicates");
    expect(await screen.findByText("Server error. Please try again shortly.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("merges a pair: states the consequence, sends the chosen values and opens the survivor", async () => {
    const fetchMock = mockApi([
      { path: DUPLICATES, body: { items: [pair], total: 1 } },
      { path: `/people/${A}`, body: anaA },
      { path: `/people/${B}`, body: anaB },
      { method: "POST", path: `/people/${A}/merge`, body: anaA },
    ]);
    renderPage(<DuplicatesPage />, "/duplicates");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Merge Ana Example and Anna Example" }));

    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/goes to the trash and cannot be restored/)).toBeInTheDocument();
    // Both disagree on the first name and the display name: the owner decides each one.
    const firstName = within(dialog).getByRole("group", { name: "First name" });
    await user.click(within(firstName).getByRole("radio", { name: "Anna" }));
    await user.click(within(dialog).getByRole("button", { name: "Merge" }));

    expect(await screen.findByText(`navigated:/people/${A}`)).toBeInTheDocument();
    const [, init] = fetchMock.mock.calls.find(([, i]) => i?.method === "POST")!;
    expect(JSON.parse(String(init?.body))).toEqual({ otherId: B, keep: { firstName: "other" } });
  });

  it("lets the owner keep the other person instead", async () => {
    const fetchMock = mockApi([
      { path: DUPLICATES, body: { items: [pair], total: 1 } },
      { path: `/people/${A}`, body: anaA },
      { path: `/people/${B}`, body: anaB },
      { method: "POST", path: `/people/${B}/merge`, body: anaB },
    ]);
    renderPage(<DuplicatesPage />, "/duplicates");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Merge Ana Example and Anna Example" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByRole("radio", { name: "Keep Anna Example" }));
    await user.click(within(dialog).getByRole("button", { name: "Merge" }));
    expect(await screen.findByText(`navigated:/people/${B}`)).toBeInTheDocument();
    const [url, init] = fetchMock.mock.calls.find(([, i]) => i?.method === "POST")!;
    expect(url).toBe(`/api/v1/people/${B}/merge`);
    expect(JSON.parse(String(init?.body))).toEqual({ otherId: A });
  });

  it("merges two people picked by hand", async () => {
    mockApi([
      { path: DUPLICATES, body: { items: [], total: 0 } },
      { path: "/people?limit=20", body: { items: [summary(A, "Ana Example", null), summary(B, "Anna Example", null)], total: 2 } },
      { path: `/people/${A}`, body: anaA },
      { path: `/people/${B}`, body: anaB },
    ]);
    renderPage(<DuplicatesPage />, "/duplicates");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Merge two people" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox", { name: "First person" }));
    await user.click(await screen.findByRole("option", { name: "Ana Example" }));
    await user.click(within(dialog).getByRole("combobox", { name: "Second person" }));
    await user.click(await screen.findByRole("option", { name: "Anna Example" }));
    await user.click(within(dialog).getByRole("button", { name: "Next" }));
    expect(await screen.findByText(/goes to the trash and cannot be restored/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole("dialog")).toHaveLength(1));
  });
});
