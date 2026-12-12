import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderPage } from "../../test/utils";
import { account, ACCOUNT_ID } from "./fixtures";
import { ContactsImportSection } from "./ContactsImportSection";
import { apiError, routeFetch } from "./routeFetch";

const TOKEN = "0190ffff-0000-7000-8000-000000000001";
const BOB_ID = "01900000-0000-7000-8000-0000000000b1";
const preview = {
  token: TOKEN,
  expiresAt: "2027-02-10T12:15:00.000Z",
  complete: true,
  counts: { cards: 6, new: 3, duplicates: 1, unchanged: 1, changed: 1, removed: 1, ignored: 0, rejected: 1 },
  people: [
    { position: 1, displayName: "Ana Example", primaryPhone: "+1 555 0100", primaryEmail: "ana@example.com", duplicateOf: null },
    { position: 2, displayName: "Carol Example", primaryPhone: null, primaryEmail: null, duplicateOf: null },
    { position: 3, displayName: "Dan Example", primaryPhone: null, primaryEmail: "dan@example.com", duplicateOf: { id: BOB_ID, displayName: "Dan E." } },
  ],
  groupsToCreate: ["Friends"],
  changed: [{ person: { id: BOB_ID, displayName: "Bob Example" }, fields: ["phone", "email"] }],
  removed: [{ person: { id: "01900000-0000-7000-8000-0000000000b2", displayName: "Eve Example" } }],
  warnings: [{ code: "photos_skipped", count: 2 }],
  rejected: [{ position: 6, reason: "too_large" }],
};
const result = {
  created: { people: 1, groups: 1, importantDates: 0 },
  linked: 1,
  ignored: 1,
  changedAcknowledged: 1,
  removedAcknowledged: 1,
  rejected: 1,
  warnings: [],
};
const base = [{ path: "/icloud/accounts", reply: { body: { items: [account()], providers: ["icloud"] } } }];
const previewPath = `/icloud/accounts/${ACCOUNT_ID}/contacts/preview`;
const importPath = `/icloud/accounts/${ACCOUNT_ID}/contacts/import`;

describe("ContactsImportSection", () => {
  it("renders nothing without an iCloud account", async () => {
    routeFetch([{ path: "/icloud/accounts", reply: { body: { items: [], providers: ["icloud"] } } }]);
    const { queryClient } = renderPage(<ContactsImportSection />);
    await waitFor(() => expect(queryClient.getQueryState(["icloud", "accounts"])?.status).toBe("success"));
    expect(screen.queryByRole("heading", { name: "Contacts from iCloud" })).not.toBeInTheDocument();
  });

  it("previews what is new, a duplicate, what changed and what left iCloud, then imports exactly the choices made", async () => {
    const fetchMock = routeFetch([...base, { method: "POST", path: previewPath, reply: { body: preview } }, { method: "POST", path: importPath, reply: { body: result } }]);
    renderPage(<ContactsImportSection />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Read contacts of ana@example.com" }));

    expect(await screen.findByText("3 new · 1 looks like a stored person · 1 already imported · 1 changed in iCloud · 1 no longer in iCloud")).toBeInTheDocument();
    expect(screen.getByText("New groups: Friends")).toBeInTheDocument();
    expect(screen.getByText("2 photos were skipped; photos are not imported.")).toBeInTheDocument();
    expect(screen.getByText("Card 6: the card is too large")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "New people" });
    expect(within(list).getByText("Looks like Dan E., already stored")).toBeInTheDocument();
    const changed = screen.getByRole("list", { name: "Changed in iCloud" });
    expect(within(changed).getByRole("link", { name: "Bob Example" })).toHaveAttribute("href", `/people/${BOB_ID}`);
    expect(within(changed).getByText("phone, e-mail")).toBeInTheDocument();
    expect(screen.getByText("Philotes does not change these people; update them yourself if you want.")).toBeInTheDocument();
    expect(screen.getByText("Nothing is deleted in Philotes.")).toBeInTheDocument();

    // Dan is a duplicate that will be linked, Carol is unchecked: only Ana is created.
    await user.click(screen.getByRole("checkbox", { name: "Import Carol Example" }));
    expect(screen.getByRole("radio", { name: "Link to the existing person (nothing is changed)" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Import 1 person" }));

    expect(await screen.findByText("Contacts imported")).toBeInTheDocument();
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/contacts/import"))!;
    expect(JSON.parse(String(call[1]!.body))).toEqual({ token: TOKEN, duplicates: "link", ignore: [2] });
    expect(screen.getByText("1 card linked to a person already stored.")).toBeInTheDocument();
  });

  it("sends 'create' when the owner wants duplicates created anyway", async () => {
    const fetchMock = routeFetch([...base, { method: "POST", path: previewPath, reply: { body: preview } }, { method: "POST", path: importPath, reply: { body: result } }]);
    renderPage(<ContactsImportSection />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Read contacts of ana@example.com" }));
    await user.click(await screen.findByRole("radio", { name: "Create them anyway" }));
    await user.click(screen.getByRole("button", { name: "Import 3 people" }));
    await screen.findByText("Contacts imported");
    expect(JSON.parse(String(fetchMock.mock.calls.find(([url]) => String(url).endsWith("/contacts/import"))![1]!.body))).toMatchObject({ duplicates: "create", ignore: [] });
  });

  it("offers to read again when the preview expired, and warns that a partial listing reports no removals", async () => {
    routeFetch([
      ...base,
      { method: "POST", path: previewPath, reply: { body: { ...preview, complete: false } } },
      { method: "POST", path: importPath, reply: apiError(409, "ICLOUD_IMPORT_EXPIRED") },
    ]);
    renderPage(<ContactsImportSection />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Read contacts of ana@example.com" }));
    expect(await screen.findByText("Not every card could be read; nothing is reported as removed.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Import 2 people" }));
    expect(await screen.findByText("The preview expired; read the contacts again.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Read again" })).toBeInTheDocument();
  });

  it("says so when there is nothing new, and offers no import", async () => {
    routeFetch([
      ...base,
      { method: "POST", path: previewPath, reply: { body: { ...preview, counts: { ...preview.counts, new: 0, duplicates: 0, changed: 0, removed: 0, rejected: 0 }, people: [], changed: [], removed: [], rejected: [], warnings: [], groupsToCreate: [] } } },
    ]);
    renderPage(<ContactsImportSection />);
    await userEvent.click(await screen.findByRole("button", { name: "Read contacts of ana@example.com" }));
    expect(await screen.findByText("Nothing new in iCloud.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Import|Confirm/ })).not.toBeInTheDocument();
  });

  it("acts only on the people the preview lists: a cut-short preview counts and sends just those", async () => {
    const fetchMock = routeFetch([
      ...base,
      { method: "POST", path: previewPath, reply: { body: { ...preview, counts: { ...preview.counts, new: 9 } } } },
      { method: "POST", path: importPath, reply: { body: result } },
    ]);
    renderPage(<ContactsImportSection />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Read contacts of ana@example.com" }));
    expect(await screen.findByText("Showing the first 3 of 9. The others stay for the next reading.")).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Import Carol Example" }));
    await user.click(screen.getByRole("button", { name: "Import 1 person" }));
    await screen.findByText("Contacts imported");
    expect(JSON.parse(String(fetchMock.mock.calls.find(([url]) => String(url).endsWith("/contacts/import"))![1]!.body)).ignore).toEqual([2]);
  });

  it("forgets the choices of an old preview when the contacts are read again", async () => {
    let reads = 0;
    routeFetch([
      ...base,
      { method: "POST", path: previewPath, reply: () => ({ body: { ...preview, token: `0190ffff-0000-7000-8000-00000000000${++reads}` } }) },
      { method: "POST", path: importPath, reply: apiError(409, "ICLOUD_IMPORT_EXPIRED") },
    ]);
    renderPage(<ContactsImportSection />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Read contacts of ana@example.com" }));
    await user.click(await screen.findByRole("checkbox", { name: "Import Carol Example" }));
    await user.click(screen.getByRole("button", { name: "Import 1 person" }));
    await user.click(await screen.findByRole("button", { name: "Read again" }));
    expect(await screen.findByRole("checkbox", { name: "Import Carol Example" })).toBeChecked();
  });
});
