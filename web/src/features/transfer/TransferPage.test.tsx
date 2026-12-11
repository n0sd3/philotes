import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockApi, renderPage } from "../../test/utils";
import { countsSummary } from "./countsSummary";
import TransferPage from "./TransferPage";

const VCARD = "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ana Example\r\nTEL:+1 555 0100\r\nEND:VCARD\r\n";
const ANA_ID = "01900000-0000-7000-8000-00000000000a";

const preview = {
  format: "vcard",
  counts: { people: 2, groups: 1, importantDates: 1, relationships: 0, reminders: 0, journalEntries: 0, duplicates: 1, rejected: 1 },
  people: [
    { position: 1, displayName: "Ana Example", primaryPhone: "+1 555 0100", primaryEmail: "ana@example.com", duplicateOf: { id: ANA_ID, displayName: "Ana E." } },
    { position: 2, displayName: "Bob Example", primaryPhone: null, primaryEmail: null, duplicateOf: null },
  ],
  groupsToCreate: ["Friends"],
  warnings: [{ code: "photos_skipped", count: 2 }],
  rejected: [{ position: 3, reason: "invalid", path: "notes" }],
};

const result = {
  created: { people: 1, groups: 1, importantDates: 1, relationshipTypes: 0, relationships: 0, reminders: 0, journalEntries: 0 },
  skippedDuplicates: 1,
  rejected: 1,
  warnings: [],
};

describe("TransferPage", () => {
  it("previews a vCard, skips duplicates by default and shows the result", async () => {
    const fetchMock = mockApi([
      { method: "POST", path: "/transfer/import/preview", body: preview },
      { method: "POST", path: "/transfer/import", body: result },
    ]);
    renderPage(<TransferPage />);
    const user = userEvent.setup();
    await user.upload(screen.getByLabelText("Import file (.vcf or .json)"), new File([VCARD], "contacts.vcf", { type: "text/vcard" }));

    expect(await screen.findByText("What will be created from contacts.vcf")).toBeInTheDocument();
    expect(screen.getByText("2 people · 1 new group · 1 important date")).toBeInTheDocument();
    expect(screen.getByText("New groups: Friends")).toBeInTheDocument();
    expect(screen.getByText("2 photos were skipped; photos are not imported.")).toBeInTheDocument();
    expect(screen.getByText("Entry 3: a field has an invalid value (notes)")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "People in the file" });
    expect(within(list).getByText("Looks like Ana E., already stored")).toBeInTheDocument();
    expect(within(list).getByText("Bob Example")).toBeInTheDocument();

    const previewCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/transfer/import/preview"))!;
    expect(JSON.parse(String(previewCall[1]?.body))).toEqual({ format: "vcard", content: VCARD });

    const skip = screen.getByRole("checkbox", { name: /Skip people who look like ones already stored \(1\)/ });
    expect(skip).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Import 1 person" }));
    expect(await screen.findByText("Import finished")).toBeInTheDocument();
    expect(screen.getByText("Created: 1 person · 1 new group · 1 important date.")).toBeInTheDocument();
    expect(screen.getByText("1 person was skipped because they looked like someone already stored.")).toBeInTheDocument();
    const importCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/transfer/import"))!;
    expect(JSON.parse(String(importCall[1]?.body))).toEqual({ format: "vcard", content: VCARD, skipDuplicates: true });

    await user.click(screen.getByRole("button", { name: "Import another file" }));
    expect(screen.getByRole("button", { name: "Choose a file" })).toBeInTheDocument();
  });

  it("detects a backup by its extension and imports duplicates when the box is cleared", async () => {
    const fetchMock = mockApi([
      { method: "POST", path: "/transfer/import/preview", body: { ...preview, format: "json", warnings: [], rejected: [], counts: { ...preview.counts, rejected: 0 } } },
      { method: "POST", path: "/transfer/import", body: result },
    ]);
    renderPage(<TransferPage />);
    const user = userEvent.setup();
    await user.upload(screen.getByLabelText("Import file (.vcf or .json)"), new File(["{}"], "backup.json", { type: "application/json" }));
    await user.click(await screen.findByRole("checkbox", { name: /Skip people/ }));
    await user.click(screen.getByRole("button", { name: "Import 2 people" }));
    await screen.findByText("Import finished");
    const importCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/transfer/import"))!;
    expect(JSON.parse(String(importCall[1]?.body))).toEqual({ format: "json", content: "{}", skipDuplicates: false });
  });

  it("explains a file the server cannot read and lets the owner cancel", async () => {
    mockApi([{ method: "POST", path: "/transfer/import/preview", status: 400, body: { error: { code: "TRANSFER_INVALID_FILE", message: "x" } } }]);
    renderPage(<TransferPage />);
    const user = userEvent.setup();
    await user.upload(screen.getByLabelText("Import file (.vcf or .json)"), new File(["hello"], "notes.vcf"));
    expect(await screen.findByText("This file is not a vCard file or a Philotes backup.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("offers both downloads and says the JSON file is the full backup", () => {
    renderPage(<TransferPage />);
    expect(screen.getByRole("link", { name: "Download vCard" })).toHaveAttribute("href", "/api/v1/transfer/export/vcard");
    expect(screen.getByRole("link", { name: "Download backup" })).toHaveAttribute("href", "/api/v1/transfer/export/json");
    expect(screen.getByText(/The complete backup of your content/)).toBeInTheDocument();
    expect(screen.getByText(/Relationships, reminders and the journal are not included/)).toBeInTheDocument();
  });

  it("shows nothing to import for an empty file", async () => {
    mockApi([
      {
        method: "POST",
        path: "/transfer/import/preview",
        body: { ...preview, counts: { ...preview.counts, people: 0, groups: 0, importantDates: 0, duplicates: 0, rejected: 0 }, people: [], groupsToCreate: [], warnings: [], rejected: [] },
      },
    ]);
    renderPage(<TransferPage />);
    await userEvent.setup().upload(screen.getByLabelText("Import file (.vcf or .json)"), new File([VCARD], "empty.vcf"));
    expect(await screen.findByText("There is nothing to import in this file.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Import" })).toBeDisabled());
  });
});

describe("countsSummary", () => {
  it("lists only the non-zero counts, in a fixed order", () => {
    const t = ((key: string, o: { count: number }) => `${key}:${o.count}`) as never;
    expect(countsSummary(t, { journalEntries: 2, people: 1, groups: 0 })).toBe("transfer.preview.counts.people:1 · transfer.preview.counts.journalEntries:2");
    expect(countsSummary(t, {})).toBe("");
  });
});
