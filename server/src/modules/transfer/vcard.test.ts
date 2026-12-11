import type { TransferPerson } from "@philotes/shared";
import { describe, expect, it } from "vitest";
import { buildPlan } from "./plan.js";
import { escapeText, foldLine, parseProperty, splitUnescaped, unescapeText, unfold } from "./vcard-lines.js";
import { parseVCardDate, readVCards } from "./vcard-read.js";
import { writeVCards } from "./vcard-write.js";

const OPTIONS = { orgLabel: "Organization", titleLabel: "Job title" };
const read = (text: string) => readVCards(text, OPTIONS);
const card = (...lines: string[]) => ["BEGIN:VCARD", ...lines, "END:VCARD"].join("\r\n");

describe("vcard lines", () => {
  it("unfolds continuation lines, accepts CRLF, LF and a byte-order mark", () => {
    expect(unfold("\uFEFFNOTE:one\r\n two\r\n\tthree\nFN:Ana\rTEL:1")).toEqual(["NOTE:onetwothree", "FN:Ana", "TEL:1"]);
  });

  it("parses group, parameters (quoted and bare) and the raw value", () => {
    const p = parseProperty('item1.tel;TYPE="work,voice";PREF=1;home:+1 555 0100')!;
    expect(p.group).toBe("item1");
    expect(p.name).toBe("TEL");
    expect(p.params.get("TYPE")).toEqual(["work", "voice", "home"]);
    expect(p.params.get("PREF")).toEqual(["1"]);
    expect(p.raw).toBe("+1 555 0100");
    expect(parseProperty('ADR;LABEL="a:b":;;x')!.raw).toBe(";;x");
    expect(parseProperty("no colon here")).toBeNull();
  });

  it("splits structured values only at unescaped separators and unescapes text", () => {
    expect(splitUnescaped(String.raw`a\;b;c\\;d`, ";")).toEqual([String.raw`a\;b`, String.raw`c\\`, "d"]);
    expect(unescapeText(String.raw`line\none\, two\; \\ \x`)).toBe("line\none, two; \\ x");
    expect(unescapeText(escapeText("a,b;c\\d\ne"))).toBe("a,b;c\\d\ne");
  });

  it("folds long lines at 75 octets without cutting a character", () => {
    const folded = foldLine(`NOTE:${"é".repeat(100)}`);
    const parts = folded.split("\r\n ");
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(Buffer.byteLength(part)).toBeLessThanOrEqual(75);
    expect(parts.join("")).toBe(`NOTE:${"é".repeat(100)}`);
  });
});

describe("vcard dates", () => {
  it.each([
    ["19960415", { year: 1996, month: 4, day: 15 }],
    ["1996-04-15", { year: 1996, month: 4, day: 15 }],
    ["1996-04-15T10:00:00Z", { year: 1996, month: 4, day: 15 }],
    ["--0415", { year: null, month: 4, day: 15 }],
    ["--04-15", { year: null, month: 4, day: 15 }],
    ["1604-04-15", { year: null, month: 4, day: 15 }],
    ["0000-04-15", { year: null, month: 4, day: 15 }],
  ])("reads %s", (text, expected) => expect(parseVCardDate(text)).toEqual(expected));

  it("rejects text that is not a date", () => expect(parseVCardDate("next week")).toBeNull());
});

describe("readVCards", () => {
  it("reads a 3.0 card with grouped properties, labels, escapes and the preferred number", () => {
    const result = read(
      card(
        "VERSION:3.0",
        "N:Example;Ana;Maria;;",
        "FN:Ana Example",
        "NICKNAME:Aninha,Ani",
        "TEL;TYPE=CELL:+1 555 0100",
        "item1.TEL;TYPE=HOME;TYPE=pref:+1 555 0101",
        "item1.X-ABLabel:_$!<Mobile>!$_",
        "item2.EMAIL;TYPE=INTERNET:mailto:ana@example.com",
        "ADR;TYPE=HOME:;;1 Example St;Springfield;IL;62701;USA",
        "URL:https://example.com/ana",
        "BDAY:--0415",
        "ANNIVERSARY:20100601",
        "NOTE:Line one\\nLine two\\, with comma",
        "ORG:Example Inc.;Sales",
        "TITLE:Engineer",
        "CATEGORIES:Friends,Work,friends",
        "X-SOCIALPROFILE;TYPE=twitter:https://twitter.example/ana",
      ),
    );
    expect(result.rejected).toEqual([]);
    const [person] = result.people as [TransferPerson];
    expect(person).toMatchObject({ firstName: "Ana Maria", lastName: "Example", nickname: "Aninha", notes: "Line one\nLine two, with comma" });
    expect(person.displayName).toBe("Ana Example"); // differs from "Ana Maria Example", so kept
    expect(person.contactPoints).toEqual([
      { kind: "phone", label: "cell", value: "+1 555 0100", isPrimary: false },
      { kind: "phone", label: "Mobile", value: "+1 555 0101", isPrimary: true },
      { kind: "email", label: null, value: "ana@example.com", isPrimary: false },
      { kind: "address", label: "home", value: "1 Example St, Springfield, IL, 62701, USA", details: { street: "1 Example St", city: "Springfield", region: "IL", postalCode: "62701", country: "USA" }, isPrimary: false },
      { kind: "url", label: null, value: "https://example.com/ana", isPrimary: false },
      { kind: "social", label: "twitter", value: "https://twitter.example/ana", isPrimary: false },
    ]);
    expect(person.dates).toEqual([
      { kind: "birthday", month: 4, day: 15, year: null, recurring: true },
      { kind: "anniversary", month: 6, day: 1, year: 2010, recurring: true },
    ]);
    expect(person.fields).toEqual([
      { label: "Organization", value: "Example Inc., Sales" },
      { label: "Job title", value: "Engineer" },
    ]);
    expect(person.groups).toEqual(["Friends", "Work"]);
  });

  it("reads several 4.0 cards from one LF file and derives the display name from N", () => {
    const text = [
      "BEGIN:VCARD", "VERSION:4.0", "N:Example;Bob;;;", "TEL;VALUE=uri;PREF=2:tel:+1-555-0102", "TEL;PREF=1:+1 555 0103", "END:VCARD",
      "BEGIN:VCARD", "VERSION:4.0", "FN:Company Example", "END:VCARD",
    ].join("\n");
    const result = read(text);
    expect(result.people).toHaveLength(2);
    expect(result.people[0]!.displayName).toBeNull(); // follows the names
    expect(result.people[0]!.contactPoints!.map((p) => [p.value, p.isPrimary])).toEqual([["+1-555-0102", false], ["+1 555 0103", true]]);
    expect(result.people[1]!.displayName).toBe("Company Example");
  });

  it("counts unknown properties and photos instead of failing", () => {
    const result = read(card("FN:Ana Example", "PHOTO;ENCODING=b:AAAA", "X-CUSTOM:1", "GEO:1;2", "garbage line", "UID:abc", "REV:2026"));
    expect(result.people).toHaveLength(1);
    expect(result.photosSkipped).toBe(1);
    expect(result.propertiesIgnored).toBe(3);
  });

  it("reports a malformed card and keeps reading the others", () => {
    const text = [card("FN:One Example"), "BEGIN:VCARD", "FN:Broken", card("FN:Two Example"), "BEGIN:VCARD", "FN:Unfinished"].join("\r\n");
    const result = read(text);
    expect(result.people.map((p) => p.displayName)).toEqual(["One Example", "Two Example"]);
    expect(result.rejected).toEqual([
      { position: 2, reason: "malformed" },
      { position: 4, reason: "malformed" },
    ]);
  });

  it("rejects a nameless card, an unsupported version and an oversized field with the field's name only", () => {
    const result = read([card("TEL:+1 555 0100"), card("VERSION:2.1", "FN:Old Example"), card("FN:Big Example", `NOTE:${"x".repeat(20001)}`), card("FN:Fine Example")].join("\r\n"));
    expect(result.people.map((p) => p.displayName)).toEqual(["Fine Example"]);
    expect(result.rejected).toEqual([
      { position: 1, reason: "no_name", path: "displayName" },
      { position: 2, reason: "unsupported_version" },
      { position: 3, reason: "invalid", path: "notes" },
    ]);
  });

  it("ignores impossible dates with a count", () => {
    const result = read(card("FN:Ana Example", "BDAY:19960230", "BDAY:soon"));
    expect(result.people[0]!.dates).toEqual([]);
    expect(result.datesIgnored).toBe(2);
  });

  it("knows a text with no card is not a vCard file", () => {
    expect(read("hello").noCards).toBe(true);
    expect(() => buildPlan("vcard", "hello", OPTIONS)).toThrowError(/not a valid import file/);
  });
});

describe("writeVCards", () => {
  it("writes 4.0 cards with escapes, preferred marks and no-year dates", () => {
    const text = writeVCards([
      {
        firstName: "Ana",
        lastName: "Example",
        displayName: "Ana, Example",
        notes: "a;b\nc",
        contactPoints: [
          { kind: "phone", label: "Cell", value: "+1 555 0100", isPrimary: true },
          { kind: "address", value: "1 Example St", details: null },
        ],
        dates: [{ kind: "birthday", month: 4, day: 15, year: null, recurring: true }],
        groups: ["Friends"],
      },
    ]);
    expect(text).toContain("BEGIN:VCARD\r\nVERSION:4.0\r\nFN:Ana\\, Example\r\nN:Example;Ana;;;\r\n");
    expect(text).toContain("TEL;TYPE=cell;PREF=1:+1 555 0100");
    expect(text).toContain("ADR:;;1 Example St;;;;");
    expect(text).toContain("BDAY:--0415");
    expect(text).toContain("CATEGORIES:Friends");
    expect(text).toContain("NOTE:a\\;b\\nc");
    expect(text.endsWith("END:VCARD\r\n")).toBe(true);
    expect(writeVCards([])).toBe("");
  });

  it("round-trips names, phones, e-mails, addresses, birthdays, groups and notes", () => {
    const people: TransferPerson[] = [
      {
        firstName: "Ana",
        lastName: "Example",
        nickname: "Ani",
        displayName: "Ana Example",
        notes: "Likes tea; hates, coffee\nSecond line",
        contactPoints: [
          { kind: "phone", label: "cell", value: "+1 555 0100", isPrimary: true },
          { kind: "email", label: "work", value: "ana@example.com", isPrimary: true },
          { kind: "address", label: "home", value: "1 Example St, Springfield", details: { street: "1 Example St", city: "Springfield" } },
        ],
        fields: [{ label: "Organization", value: "Example Inc." }],
        dates: [
          { kind: "birthday", month: 4, day: 15, year: 1990, recurring: true },
          { kind: "anniversary", month: 6, day: 1, year: null, recurring: true },
        ],
        groups: ["Friends", "Work, team"],
      },
      { displayName: "Só Nome Ção" },
    ];
    const back = read(writeVCards(people));
    expect(back.rejected).toEqual([]);
    const [first, second] = back.people;
    expect(first).toMatchObject({ firstName: "Ana", lastName: "Example", nickname: "Ani", notes: people[0]!.notes, groups: ["Friends", "Work, team"] });
    expect(first!.contactPoints).toMatchObject([
      { kind: "phone", label: "cell", value: "+1 555 0100", isPrimary: true },
      { kind: "email", label: "work", value: "ana@example.com", isPrimary: true },
      { kind: "address", label: "home", value: "1 Example St, Springfield" },
    ]);
    expect(first!.dates).toMatchObject([{ kind: "birthday", month: 4, day: 15, year: 1990 }, { kind: "anniversary", month: 6, day: 1, year: null }]);
    expect(first!.fields).toEqual([{ label: "Organization", value: "Example Inc." }]);
    expect(second!.displayName).toBe("Só Nome Ção");
  });
});

describe("hostile input", () => {
  it("never lets a line break in a link start a new property or card", () => {
    const text = writeVCards([
      {
        firstName: "Ana",
        contactPoints: [
          { kind: "url", value: "https://a.example\r\nEND:VCARD\r\nBEGIN:VCARD\r\nFN:Injected" },
          { kind: "social", value: "ana\nTEL:+1 555 0199" },
        ],
      } as TransferPerson,
    ]);
    const lines = unfold(text);
    expect(lines.filter((line) => line === "BEGIN:VCARD" || line === "END:VCARD")).toEqual(["BEGIN:VCARD", "END:VCARD"]);
    expect(lines.filter((line) => /^(FN|TEL)\b/.test(line))).toEqual(["FN:Ana"]);
  });

  it("reads a line with a huge number of parameters and a card with a huge number of categories in linear time", () => {
    const started = performance.now();
    const property = parseProperty(`TEL${";a".repeat(200_000)}:1`)!;
    expect(property.params.get("TYPE")).toHaveLength(200_000);
    const categories = Array.from({ length: 100_000 }, (_, i) => `c${i}`).join(",");
    read(card("VERSION:4.0", "FN:Ana Example", `CATEGORIES:${categories}`, `CATEGORIES:${categories.toUpperCase()}`));
    // Quadratic code needs minutes here; linear code needs well under a second.
    expect(performance.now() - started).toBeLessThan(5000);
  });
});
