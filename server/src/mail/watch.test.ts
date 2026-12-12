// The job's budget covers everything it awaits, the purge of old send keys included.
import { afterEach, describe, expect, it } from "vitest";
import { MAIL_LIMITS } from "./providers.js";
import type { MailRuntime } from "./runtime.js";
import { runMailWatch } from "./watch.js";

const saved = MAIL_LIMITS.watchBudgetMs;
afterEach(() => {
  MAIL_LIMITS.watchBudgetMs = saved;
});

describe("runMailWatch", () => {
  it("returns within its budget even when the purge hangs", async () => {
    MAIL_LIMITS.watchBudgetMs = 50;
    const rows = () => Object.assign(Promise.resolve([]), { orderBy: () => Promise.resolve([]) });
    const runtime = {
      db: { select: () => ({ from: () => ({ where: rows }) }), delete: () => ({ where: () => new Promise(() => undefined) }) },
    } as unknown as MailRuntime;
    const outcome = await Promise.race([runMailWatch(runtime, new Date()).then(() => "done"), new Promise((resolve) => setTimeout(() => resolve("hung"), 1000))]);
    expect(outcome).toBe("done");
  });
});
