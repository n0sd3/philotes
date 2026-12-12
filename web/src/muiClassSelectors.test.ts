import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { sourceFiles } from "./test/sourceFiles";

// An MUI upgrade renames or drops generated classes (MuiTabs-flexContainer, MuiButton-outlinedPrimary...), and a
// selector on a class that no longer exists silently stops styling. Selectors may only name classes that the
// installed @mui/material generates (read from its *Classes.js files).
const muiDir = dirname(createRequire(import.meta.url).resolve("@mui/material/package.json"));

const cache = new Map<string, Set<string>>();
function classesOf(component: string): Set<string> {
  let names = cache.get(component);
  if (!names) {
    names = new Set();
    const dir = join(muiDir, component);
    if (existsSync(dir)) {
      for (const file of readdirSync(dir).filter((f) => /Classes\.js$/.test(f))) {
        const source = readFileSync(join(dir, file), "utf8");
        for (const [, name] of source.matchAll(/'([A-Za-z0-9-]+)'/g)) names.add(name!);
        for (const [, prefix] of source.matchAll(/`([a-z]+-[a-z]+)-\$\{/g)) names.add(`${prefix}-*`);
      }
    }
    cache.set(component, names);
  }
  return names;
}

const exists = (names: Set<string>, slot: string) =>
  names.has(slot) || [...names].some((name) => name.endsWith("-*") && slot.startsWith(name.slice(0, -1)));

describe("MUI class selectors", () => {
  it("reads the class lists of the installed @mui/material", () => {
    expect(classesOf("Button").has("outlined")).toBe(true);
  });

  it("only names classes that exist", () => {
    const missing: string[] = [];
    for (const file of sourceFiles()) {
      for (const [cls, component, slot] of file.text.matchAll(/\bMui([A-Z][A-Za-z]+)-([a-zA-Z0-9-]*[a-zA-Z0-9])/g)) {
        const names = classesOf(component!);
        // An unknown component (typo, or removed by an upgrade) has no class list: that is a miss too.
        if (!exists(names, slot!)) missing.push(`${file.path}: ${cls}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
