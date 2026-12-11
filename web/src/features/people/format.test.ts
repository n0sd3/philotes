import { describe, expect, it } from "vitest";
import { contactHref } from "./format";

describe("contactHref", () => {
  it("links only plain e-mail addresses, so a stored value cannot add hidden recipients", () => {
    expect(contactHref("email", "friend+news@example.com")).toBe("mailto:friend+news@example.com");
    expect(contactHref("email", "friend@example.com?bcc=other@example.net")).toBeUndefined();
    expect(contactHref("email", "friend@example.com,other@example.net")).toBeUndefined();
    expect(contactHref("email", "friend@example.com&cc=x")).toBeUndefined();
    expect(contactHref("email", "not an address")).toBeUndefined();
  });

  it("keeps only digits and + in a phone link", () => {
    expect(contactHref("phone", "+55 (11) 98765-4321")).toBe("tel:+5511987654321");
    expect(contactHref("phone", "123?body=x;ext=9")).toBe("tel:1239");
    expect(contactHref("phone", "call me")).toBeUndefined();
  });

  it("links only http(s) web addresses", () => {
    expect(contactHref("url", "https://example.com")).toBe("https://example.com");
    expect(contactHref("url", "javascript:alert(1)")).toBeUndefined();
  });
});
