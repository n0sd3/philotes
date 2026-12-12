import { describe, expect, it } from "vitest";
import { formatAddress, parseRecipients } from "./address";

describe("parseRecipients", () => {
  it("reads a bare address, a named one and one in angle brackets", () => {
    expect(parseRecipients("ana@example.com, Bob Example <bob@example.com>; <carol@example.com>")).toEqual([
      { name: "", address: "ana@example.com", valid: true },
      { name: "Bob Example", address: "bob@example.com", valid: true },
      { name: "", address: "carol@example.com", valid: true },
    ]);
  });

  it("keeps a comma inside a quoted name", () => {
    expect(parseRecipients('"Example, Ana" <ana@example.com>, bob@example.com')).toEqual([
      { name: "Example, Ana", address: "ana@example.com", valid: true },
      { name: "", address: "bob@example.com", valid: true },
    ]);
  });

  it("lower-cases, drops repeats and marks what is not an address as invalid, as typed", () => {
    const list = parseRecipients("ANA@Example.com, ana@example.com, not-an-address");
    expect(list).toEqual([
      { name: "", address: "ana@example.com", valid: true },
      { name: "", address: "not-an-address", valid: false },
    ]);
  });
});

describe("formatAddress", () => {
  it("quotes a name that holds punctuation", () => {
    expect(formatAddress({ name: "Ana", address: "ana@example.com" })).toBe("Ana <ana@example.com>");
    expect(formatAddress({ name: "Example, Ana", address: "ana@example.com" })).toBe('"Example, Ana" <ana@example.com>');
    expect(formatAddress({ name: "", address: "ana@example.com" })).toBe("ana@example.com");
  });
});
