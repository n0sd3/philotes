import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Tests that need a real IMAP and SMTP server: `tools/check.sh test-mail` starts a throwaway one.
export default defineConfig({
  resolve: {
    alias: { "@philotes/shared": fileURLToPath(new URL("../shared/src/index.ts", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["src/**/*.mail.test.ts"],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // One mail server for every file: files run one after another so their timings stay predictable.
    fileParallelism: false,
  },
});
