import type { PersonMailList } from "@philotes/shared";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import { account, ACCOUNT_ID, INBOX, PERSON_ID } from "./fixtures";
import PersonSection from "./PersonSection";

const item = (uid: number, over = {}): PersonMailList["items"][number] => ({
  accountId: ACCOUNT_ID,
  folderId: INBOX,
  folderRole: "inbox",
  uidValidity: "100",
  uid,
  subject: `Subject ${uid}`,
  from: { name: "Ana Example", address: "ana@example.com" },
  to: [{ name: "", address: "me@example.com" }],
  date: "2027-03-14T11:55:00.000Z",
  seen: true,
  hasAttachments: false,
  direction: "in",
  ...over,
});

const accounts = { path: "/mail/accounts", body: { items: [account()], providers: ["icloud"] } };

describe("mail PersonSection", () => {
  it("lists the recent e-mail with its direction, each row opening the message", async () => {
    mockApi([accounts, { path: `/people/${PERSON_ID}/email`, body: { items: [item(5, { seen: false }), item(4, { direction: "out", subject: "Sent one", to: [{ name: "Ana Example", address: "ana@example.com" }] })], failures: [] } }]);
    renderPage(<PersonSection personId={PERSON_ID} hasEmail />);
    const list = await screen.findByRole("list", { name: "E-mail" });
    const rows = within(list).getAllByRole("link");
    expect(rows[0]).toHaveAttribute("href", `/email/${ACCOUNT_ID}/${INBOX}/100/5`);
    expect(within(rows[0]!).getByTitle("Received")).toBeInTheDocument();
    expect(within(rows[1]!).getByTitle("Sent")).toBeInTheDocument();
  });

  it("says when nothing was exchanged, and names an account that could not be searched", async () => {
    mockApi([accounts, { path: `/people/${PERSON_ID}/email`, body: { items: [], failures: [{ accountId: ACCOUNT_ID, code: "MAIL_UNAVAILABLE" }] } }]);
    renderPage(<PersonSection personId={PERSON_ID} hasEmail />);
    expect(await screen.findByText("No recent e-mail with this person.")).toBeInTheDocument();
    expect(screen.getByText("Could not search me@example.com.")).toBeInTheDocument();
  });

  it("shows nothing when there is no account or the person has no e-mail address, and asks the server for nothing", async () => {
    const fetchMock = mockApi([{ path: "/mail/accounts", body: { items: [], providers: ["icloud"] } }]);
    renderPage(<PersonSection personId={PERSON_ID} hasEmail />);
    const asked = (mock: typeof fetchMock) => mock.mock.calls.map(([u]) => String(u));
    await waitFor(() => expect(asked(fetchMock)).toContain("/api/v1/mail/accounts"));
    expect(screen.queryByRole("heading", { name: "E-mail" })).not.toBeInTheDocument();
    cleanup();
    const second = mockApi([accounts]);
    renderPage(<PersonSection personId={PERSON_ID} hasEmail={false} />);
    await waitFor(() => expect(asked(second)).toContain("/api/v1/mail/accounts"));
    expect(screen.queryByRole("heading", { name: "E-mail" })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.concat(second.mock.calls).some(([u]) => String(u).includes("/email"))).toBe(false);
  });
});
