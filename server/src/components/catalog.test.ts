import { aiModelIds, componentIds } from "@philotes/shared";
import { describe, expect, it } from "vitest";
import { CATALOG } from "./catalog.js";

describe("catalog", () => {
  it("pins every artifact: https URL, a size and a full SHA-256; archives by platform type", () => {
    for (const id of componentIds) {
      const { artifacts } = CATALOG[id];
      if (artifacts === "manifest") continue;
      for (const [platform, list] of Object.entries(artifacts)) {
        for (const artifact of list!) {
          expect(new URL(artifact.url).protocol, id).toBe("https:");
          expect(artifact.size, id).toBeGreaterThan(0);
          if (artifact.type !== "npm") expect(artifact.sha256, `${id} ${platform}`).toMatch(/^[0-9a-f]{64}$/);
          // bsdtar reads zip on Windows; GNU tar on Linux reads tar.gz/tar.xz only.
          if (platform === "win32-x64" && artifact.type !== "file") expect(artifact.type, id).toBe("zip");
          if (platform !== "win32-x64") expect(artifact.type, id).not.toBe("zip");
        }
      }
    }
  });

  it("each model names its files, runs on a runtime, and is in the AI order", () => {
    for (const id of aiModelIds) {
      const entry = CATALOG[id];
      expect(entry.kind).toBe("model");
      const paths = (entry.artifacts as { any: { path: string }[] }).any.map((a) => a.path);
      expect(paths).toContain(entry.ai!.model);
      if (entry.ai!.mmproj) expect(paths).toContain(entry.ai!.mmproj);
      expect(entry.needs).toEqual([entry.ai!.runtime]);
    }
  });
});
