import { describe, expect, it } from "vitest";
import { fingerprints, readCard } from "./vcards.js";

const LABELS = { orgLabel: "Company", titleLabel: "Job title" };
const card = (...lines: string[]) => ["BEGIN:VCARD", "VERSION:3.0", ...lines, "END:VCARD", ""].join("\r\n");

describe("iCloud cards", () => {
  it("a person card reads like a .vcf file, keeping its UID", () => {
    const read = readCard(
      card("UID:urn:uuid:AAA-1", "N:Silva;Ana;;;", "FN:Ana Silva", "TEL;type=CELL;type=pref:+55 11 91234-5678", "EMAIL;type=INTERNET:ana@example.com", "ORG:Acme;", "BDAY:1990-04-02", "PHOTO;ENCODING=b;TYPE=JPEG:AAAA"),
      LABELS,
    );
    expect(read.kind).toBe("person");
    if (read.kind !== "person") return;
    expect(read.uid).toBe("AAA-1");
    expect(read.person).toMatchObject({ firstName: "Ana", lastName: "Silva" });
    expect(read.person.contactPoints?.map((p) => p.kind).sort()).toEqual(["email", "phone"]);
    expect(read.photosSkipped).toBe(1);
  });

  it("Apple's group cards (vCard 3 and 4) are groups with members, not people", () => {
    const v3 = readCard(card("X-ADDRESSBOOKSERVER-KIND:group", "FN:Family", "N:Family;;;;", "X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:AAA-1", "X-ADDRESSBOOKSERVER-MEMBER:urn:uuid:BBB-2"), LABELS);
    expect(v3).toEqual({ kind: "group", name: "Family", members: ["AAA-1", "BBB-2"] });
    const v4 = readCard(["BEGIN:VCARD", "VERSION:4.0", "KIND:group", "FN:Work", "MEMBER:urn:uuid:CCC-3", "END:VCARD"].join("\r\n"), LABELS);
    expect(v4).toEqual({ kind: "group", name: "Work", members: ["CCC-3"] });
  });

  it("a resource with two cards is rejected whole: its UID, groups and person never come from different cards", () => {
    const two = `${card("UID:A", "N:Silva;Ana;;;", "FN:Ana Silva")}${card("UID:B", "N:Costa;Bruno;;;", "FN:Bruno Costa")}`;
    expect(readCard(two, LABELS)).toEqual({ kind: "rejected", reason: "malformed" });
    expect(readCard(card("UID:A", "N:Silva;Ana;;;", "FN:Ana Silva").replace("END:VCARD\r\n", ""), LABELS)).toEqual({ kind: "rejected", reason: "malformed" });
  });

  it("a card without a name is rejected with the transfer reason", () => {
    expect(readCard(card("UID:x", "NOTE:only a note"), LABELS)).toMatchObject({ kind: "rejected" });
    expect(readCard("garbage", LABELS)).toMatchObject({ kind: "rejected" });
  });

  it("hashes are stable for the same data and tell which fields changed", () => {
    const read = (phone: string, note: string) => {
      const r = readCard(card("N:Silva;Ana;;;", "FN:Ana Silva", `TEL:${phone}`, `NOTE:${note}`, "EMAIL:ana@example.com"), LABELS);
      if (r.kind !== "person") throw new Error("not a person");
      return fingerprints(r.person);
    };
    const a = read("+1 555 0100", "hello");
    expect(read("+1 555 0100", "hello")).toEqual(a);
    const b = read("+1 555 0199", "hello");
    expect(Object.keys(a).filter((k) => a[k as keyof typeof a] !== b[k as keyof typeof b])).toEqual(["phone"]);
    for (const hash of Object.values(a)) expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });
});
