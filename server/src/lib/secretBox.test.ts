import { describe, expect, it } from "vitest";
import { createSecretBox } from "./secretBox.js";

const KEY = "unit-test-secret-key-with-more-than-32-chars";

describe("secretBox", () => {
  it("round-trips and never stores the plain text", () => {
    const box = createSecretBox(KEY);
    const sealed = box.seal('{"token":"abc"}');
    expect(sealed.startsWith("v1:")).toBe(true);
    expect(sealed).not.toContain("abc");
    expect(box.open(sealed)).toBe('{"token":"abc"}');
    expect(box.seal("same")).not.toBe(box.seal("same"));
  });

  it("detects tampering, another key and malformed envelopes", () => {
    const box = createSecretBox(KEY);
    const raw = Buffer.from(box.seal("secret value").slice(3), "base64");
    raw[raw.length - 1]! ^= 1;
    expect(() => box.open(`v1:${raw.toString("base64")}`)).toThrow();
    expect(() => createSecretBox(`${KEY}-other`).open(box.seal("x"))).toThrow();
    expect(() => box.open("secret value")).toThrow();
    expect(() => box.open("v1:AAAA")).toThrow();
  });

  it("refuses a short key", () => {
    expect(() => createSecretBox("too-short")).toThrow(/32/);
  });
});
