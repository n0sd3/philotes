import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyPatches, PATCHES } from "../scripts/patch-lib.mjs";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A fake compiled library holding every patch's original text between unrelated lines. */
function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), "ph-patch-"));
  dirs.push(dir);
  const files = new Map<string, string>();
  for (const patch of PATCHES) {
    // Patches marked `all` replace every occurrence, so their text appears twice.
    const body = patch.all ? `${patch.from}\n// between\n${patch.from}` : patch.from;
    files.set(patch.file, `${files.get(patch.file) ?? "// head\n"}${body}\n// tail\n`);
  }
  for (const [file, content] of files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return dir;
}

describe("library patch script", () => {
  it("never contains a patch's original text in its replacement (idempotence depends on it)", () => {
    for (const patch of PATCHES) expect(patch.to.includes(patch.from), patch.id).toBe(false);
    expect(new Set(PATCHES.map((p) => p.id)).size).toBe(PATCHES.length);
  });

  it("applies every patch, every occurrence of the repeated ones", () => {
    const dir = fixture();
    expect(applyPatches(dir)).toEqual({ applied: PATCHES.length, already: 0, missed: [] });
    for (const patch of PATCHES) {
      const content = readFileSync(join(dir, patch.file), "utf8");
      expect(content.includes(patch.to), patch.id).toBe(true);
      expect(content.includes(patch.from), patch.id).toBe(false);
    }
  });

  it("is idempotent", () => {
    const dir = fixture();
    applyPatches(dir);
    const before = readFileSync(join(dir, "Utils/messages-media.js"), "utf8");
    expect(applyPatches(dir)).toEqual({ applied: 0, already: PATCHES.length, missed: [] });
    expect(readFileSync(join(dir, "Utils/messages-media.js"), "utf8")).toBe(before);
  });

  it("reports a patch whose text no longer matches, and a missing file", () => {
    const dir = fixture();
    const file = join(dir, "Utils/signal.js");
    writeFileSync(file, "// the library changed\n");
    rmSync(join(dir, "Utils/auth-utils.js"));
    const result = applyPatches(dir);
    expect(result.missed).toEqual(["device-jids-without-lid: original text not found", "transaction-rethrows-failed-commit: Utils/auth-utils.js not found"]);
    expect(result.applied).toBe(PATCHES.length - 2);
  });

  it("never logs decrypted message bytes", () => {
    expect(PATCHES.map((p) => p.to).join("\n")).not.toMatch(/rawB64|toString\("base64"\)/);
  });
});
