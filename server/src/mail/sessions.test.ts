import { EventEmitter } from "node:events";
import type { FastifyBaseLogger } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAuthGate } from "./authGate.js";
import { MAIL_LIMITS } from "./providers.js";
import { type AccountConnection, type MailClient, MailSessions } from "./sessions.js";

class StubClient extends EventEmitter {
  usable = false;
  closed = false;
  capabilities = new Map<string, boolean>();
  constructor(
    readonly options: { auth: { user: string; pass: string } },
    private readonly behaviour: { refuse?: boolean; hold?: Promise<void> },
  ) {
    super();
  }
  async connect() {
    await this.behaviour.hold;
    if (this.behaviour.refuse) throw Object.assign(new Error("refused"), { authenticationFailed: true, serverResponseCode: "AUTHENTICATIONFAILED" });
    this.usable = true;
  }
  async logout() {
    this.close();
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.usable = false;
    this.emit("close");
  }
}

const noop = () => undefined;
const silent = { warn: noop, info: noop, debug: noop, error: noop } as unknown as FastifyBaseLogger;
const saved = { ...MAIL_LIMITS };
afterEach(() => Object.assign(MAIL_LIMITS, saved));

function setup(options: { refuse?: boolean; now?: () => number } = {}) {
  const clients: StubClient[] = [];
  let secret = "sealed-1";
  const marks: Array<[string, string, string]> = [];
  const behaviour: { refuse: boolean; hold?: Promise<void> } = { refuse: options.refuse ?? false };
  const sessions = new MailSessions({
    loadAccount: async (accountId): Promise<AccountConnection> => ({
      accountId,
      provider: "dev",
      endpoint: { host: "mail.test", port: 3143, security: "plain" },
      user: "ana@example.com",
      password: "pw",
      secret,
    }),
    createClient: (opts) => {
      const client = new StubClient(opts as never, behaviour);
      clients.push(client);
      return client as unknown as MailClient;
    },
    markAuthError: async (...args) => {
      marks.push(args);
    },
    gate: createAuthGate(options.now),
    log: silent,
  });
  return { sessions, clients, marks, behaviour, setSecret: (value: string) => (secret = value) };
}

describe("MailSessions", () => {
  it("reuses one connection per lane and opens a separate one for transfers", async () => {
    const { sessions, clients } = setup();
    await sessions.run("a", async () => 1);
    await sessions.run("a", async () => 2);
    expect(clients).toHaveLength(1);
    await sessions.run("a", async () => 3, { lane: "transfer" });
    expect(clients).toHaveLength(2);
    expect(sessions.connections()).toBe(2);
    await sessions.closeAll();
  });

  it("runs the commands of one lane one at a time, and a failure does not block the next", async () => {
    const { sessions } = setup();
    const order: string[] = [];
    const slow = sessions.run("a", async () => {
      order.push("slow:start");
      await new Promise((r) => setTimeout(r, 20));
      order.push("slow:end");
      throw new Error("boom");
    });
    const fast = sessions.run("a", async () => {
      order.push("fast");
      return "ok";
    });
    await expect(slow).rejects.toMatchObject({ code: "MAIL_UNAVAILABLE" });
    await expect(fast).resolves.toBe("ok");
    expect(order).toEqual(["slow:start", "slow:end", "fast"]);
    await sessions.closeAll();
  });

  it("a timeout drops the connection and the next command reconnects", async () => {
    MAIL_LIMITS.commandMs = 20;
    const { sessions, clients } = setup();
    await expect(sessions.run("a", () => new Promise(() => undefined))).rejects.toMatchObject({ code: "MAIL_TIMEOUT" });
    expect(clients[0]!.closed).toBe(true);
    await sessions.run("a", async () => "again");
    expect(clients).toHaveLength(2);
    await sessions.closeAll();
  });

  it("a dropped connection is forgotten and reopened by the next command", async () => {
    const { sessions, clients } = setup();
    await sessions.run("a", async () => 1);
    clients[0]!.close();
    await sessions.run("a", async () => 2);
    expect(clients).toHaveLength(2);
    await sessions.closeAll();
  });

  it("an over-cap answer is MAIL_TOO_LARGE and closes the connection", async () => {
    const { sessions, clients } = setup();
    await expect(
      sessions.run("a", async (client) => {
        (client as unknown as StubClient).emit("error", Object.assign(new Error("big"), { code: "ResponseTooLarge" }));
        throw new Error("Connection closed");
      }),
    ).rejects.toMatchObject({ code: "MAIL_TOO_LARGE" });
    expect(clients[0]!.closed).toBe(true);
  });

  it("a changed password closes the old connection before the next command", async () => {
    const { sessions, clients, setSecret } = setup();
    await sessions.run("a", async () => 1);
    setSecret("sealed-2");
    await sessions.run("a", async () => 2);
    expect(clients[0]!.closed).toBe(true);
    expect(clients).toHaveLength(2);
    await sessions.closeAll();
  });

  it("an unconfirmed refusal is MAIL_UNAVAILABLE and marks nothing; the confirmed one marks with the failed secret", async () => {
    let now = 0;
    const { sessions, marks } = setup({ refuse: true, now: () => now });
    await expect(sessions.run("a", async () => 1)).rejects.toMatchObject({ code: "MAIL_UNAVAILABLE", details: { code: "AUTH_FAILED" } });
    now = 5 * 60_000;
    await expect(sessions.run("a", async () => 1)).rejects.toMatchObject({ code: "MAIL_UNAVAILABLE" });
    expect(marks).toEqual([]);
    now = 11 * 60_000;
    await expect(sessions.run("a", async () => 1)).rejects.toMatchObject({ code: "MAIL_AUTH_FAILED", details: { code: "AUTH_FAILED" } });
    expect(marks).toEqual([["a", "AUTH_FAILED", "sealed-1"]]);
  });

  it("an error of loading the account (removed, auth_error) reaches the caller without connecting", async () => {
    const { sessions, clients } = setup();
    const failing = new MailSessions({
      ...(sessions as unknown as { deps: ConstructorParameters<typeof MailSessions>[0] }).deps,
      loadAccount: async () => {
        throw Object.assign(new Error("gone"), { code: "NOT_FOUND" });
      },
    });
    await expect(failing.run("a", async () => 1)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(clients).toHaveLength(0);
  });

  it("closes idle connections", async () => {
    vi.useFakeTimers();
    try {
      const { sessions, clients } = setup();
      await sessions.run("a", async () => 1);
      await sessions.run("a", async () => 1, { lane: "transfer" });
      vi.advanceTimersByTime(MAIL_LIMITS.transferIdleMs + 1);
      expect(clients[1]!.closed).toBe(true);
      expect(clients[0]!.closed).toBe(false);
      vi.advanceTimersByTime(MAIL_LIMITS.commandIdleMs);
      expect(clients[0]!.closed).toBe(true);
      expect(sessions.connections()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a server that ignores LOGOUT does not keep the socket: idle close and closeAll hard-close after logoutMs", async () => {
    vi.useFakeTimers();
    try {
      const { sessions, clients } = setup();
      await sessions.run("a", async () => 1);
      await sessions.run("b", async () => 1);
      for (const client of clients) client.logout = () => new Promise(() => undefined);
      vi.advanceTimersByTime(MAIL_LIMITS.commandIdleMs + 1);
      expect(clients[0]!.closed).toBe(false);
      vi.advanceTimersByTime(MAIL_LIMITS.logoutMs + 1);
      expect(clients.map((c) => c.closed)).toEqual([true, true]);
      await sessions.run("c", async () => 1);
      const closing = sessions.closeAll();
      vi.advanceTimersByTime(MAIL_LIMITS.logoutMs + 1);
      await closing;
      expect(clients[2]!.closed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("after forgetAccount no connection of that account stays open or opens: not even work that had already loaded the row", async () => {
    const { sessions, clients, behaviour } = setup();
    let release!: () => void;
    behaviour.hold = new Promise<void>((resolve) => (release = resolve));
    const inFlight = sessions.run("a", async () => 1);
    const settled = inFlight.catch((error) => error);
    await vi.waitFor(() => expect(clients).toHaveLength(1));
    sessions.forgetAccount("a");
    release();
    expect(await settled).toMatchObject({ code: "NOT_FOUND" });
    expect(clients[0]!.closed).toBe(true);
    await expect(sessions.run("a", async () => 2)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(clients).toHaveLength(1);
    expect(sessions.connections()).toBe(0);
    // The removal failed: the account is back.
    sessions.allow("a");
    behaviour.hold = undefined;
    await sessions.run("a", async () => 3);
    expect(clients).toHaveLength(2);
    await sessions.closeAll();
  });

  it("the memo is bounded: entries, size, a quarter per entry, and forgetAccount", () => {
    const { sessions } = setup();
    MAIL_LIMITS.memoEntries = 2;
    sessions.memorize("a", "1", "x");
    sessions.memorize("a", "2", "y");
    expect(sessions.recall("a", "1")).toBe("x");
    sessions.memorize("a", "3", "z");
    // "2" was the least recently used.
    expect(sessions.recall("a", "2")).toBeUndefined();
    expect(sessions.recall("a", "1")).toBe("x");
    MAIL_LIMITS.memoMaxChars = 100;
    sessions.memorize("a", "big", "x".repeat(30));
    expect(sessions.recall("a", "big")).toBeUndefined();
    sessions.memorize("b", "1", "other");
    sessions.forgetAccount("a");
    expect(sessions.recall("a", "1")).toBeUndefined();
    expect(sessions.recall("b", "1")).toBe("other");
  });
});
