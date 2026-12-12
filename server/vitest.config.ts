import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Tests run against the shared sources, so no build of shared is needed.
    alias: { "@philotes/shared": fileURLToPath(new URL("../shared/src/index.ts", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Tests against a real homeserver run with `tools/check.sh test-matrix` (vitest.matrix.config.ts).
    // Tests against a real IMAP/SMTP server run with `tools/check.sh test-mail` (vitest.mail.config.ts).
    // Tests against a real CalDAV/CardDAV server run with `tools/check.sh test-dav` (vitest.dav.config.ts).
    exclude: ["src/**/*.matrix.test.ts", "src/**/*.mail.test.ts", "src/**/*.dav.test.ts", "**/node_modules/**"],
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
