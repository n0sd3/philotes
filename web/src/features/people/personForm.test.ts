import type { Person } from "@philotes/shared";
import { describe, expect, it } from "vitest";
import { contactHref, personInitials } from "./format";
import { parsePersonForm, toFormValues } from "./personForm";

const person: Person = {
  id: "01900000-0000-7000-8000-0000000000a1",
  firstName: "Ana",
  lastName: "Example",
  nickname: null,
  displayName: "Ana Example",
  pronouns: null,
  howWeMet: null,
  notes: null,
  favorite: false,
  keepInTouchDays: 7,
  lastContactAt: null,
  contactPoints: [
    { id: "01900000-0000-7000-8000-0000000000c1", kind: "address", label: null, value: "1 Example St", details: { city: "Example" }, isPrimary: false, position: 0 },
  ],
  fields: [],
  groups: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("person form", () => {
  it("leaves a derived display name blank so it keeps following the names", () => {
    expect(toFormValues(person).displayName).toBe("");
    expect(toFormValues({ ...person, displayName: "Aninha" }).displayName).toBe("Aninha");
  });

  it("drops blank rows, keeps address details and maps errors to the right row", () => {
    const values = toFormValues(person);
    values.fields = [
      { key: "blank", label: " ", value: "" },
      { key: "half", label: "Pet", value: "" },
    ];
    values.contactPoints.push({ key: "empty", kind: "phone", label: "", value: "", isPrimary: false, details: null });
    const failed = parsePersonForm(values);
    expect("errors" in failed && [...failed.errors]).toEqual(["field:half"]);

    values.fields = [];
    const ok = parsePersonForm(values);
    expect("input" in ok && ok.input).toMatchObject({
      keepInTouchDays: 7,
      contactPoints: [{ kind: "address", value: "1 Example St", details: { city: "Example" } }],
    });
  });

  it("refuses a non-numeric keep-in-touch interval", () => {
    const failed = parsePersonForm({ ...toFormValues(person), keepInTouchDays: "often" });
    expect("errors" in failed && [...failed.errors]).toEqual(["keepInTouchDays"]);
  });
});

describe("format", () => {
  it("builds safe contact links", () => {
    expect(contactHref("phone", "+1 (555) 0100")).toBe("tel:+15550100");
    expect(contactHref("url", "https://example.com")).toBe("https://example.com");
    expect(contactHref("url", "javascript:alert(1)")).toBeUndefined();
    expect(contactHref("address", "1 Example St")).toBeUndefined();
  });

  it("makes initials from the first and last words", () => {
    expect(personInitials("ana maria example")).toBe("AE");
    expect(personInitials("Zé")).toBe("Z");
  });
});
