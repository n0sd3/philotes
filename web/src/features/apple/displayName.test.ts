import { describe, expect, it } from "vitest";
import { displayName } from "./displayName";

describe("displayName", () => {
  it("removes the right-to-left override and the control character that disguise a program as a text file", () => {
    expect(displayName("invoice‮txt.exe\u0007")).toBe("invoicetxt.exe");
  });

  it.each(["؜", "‎", "‏", "‪", "‫", "‬", "‭", "‮", "⁦", "⁧", "⁨", "⁩", "\u0000", "\u001F", "\u007F", "\u0085", "\u009F"])("removes U+%s", (c) => {
    expect(displayName(`a${c}b`)).toBe("ab");
  });

  it("leaves ordinary names alone, accents, emoji and right-to-left text included", () => {
    for (const name of ["relatório final.pdf", "Fotos 📷", "שלום.txt", "a b"]) expect(displayName(name)).toBe(name);
  });
});
