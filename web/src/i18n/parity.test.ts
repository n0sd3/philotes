import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const LOCALES = join(import.meta.dirname, "locales");
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

/** Dotted paths of every leaf, with i18next plural suffixes removed (pt-BR has `_many`, en does not). */
function keysOf(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null) return [prefix];
  return Object.entries(value).flatMap(([key, child]) => keysOf(child, prefix ? `${prefix}.${key}` : key));
}

const keySet = (lang: string, file: string): string[] => {
  const json: unknown = JSON.parse(readFileSync(join(LOCALES, lang, file), "utf8"));
  return [...new Set(keysOf(json).map((key) => key.replace(PLURAL_SUFFIX, "")))].sort();
};

const files = (lang: string) => readdirSync(join(LOCALES, lang)).filter((f) => f.endsWith(".json")).sort();

describe("locale parity", () => {
  it("pt-BR and en have the same files", () => {
    expect(files("en")).toEqual(files("pt-BR"));
  });

  it.each(files("pt-BR"))("%s has the same keys in pt-BR and en", (file) => {
    expect(keySet("en", file)).toEqual(keySet("pt-BR", file));
  });
});
