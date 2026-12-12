// Live IMAP sessions: per account one `command` connection (folders, lists, read, flags, moves, the new-mail
// STATUS) and one `transfer` connection (attachments, the work after a send), so a 25 MB download never holds the
// list of the same account. Each lane runs its commands one at a time; lanes and accounts never wait for each
// other. Providers cap connections per account (Gmail 15, iCloud about 5): two fit well inside.
import { createHash } from "node:crypto";
import type { MailProvider } from "@philotes/shared";
import type { FastifyBaseLogger } from "fastify";
import type { ImapFlow, ImapFlowOptions } from "imapflow";
import type { AuthGate } from "./authGate.js";
import { classifyImapError, isOversized, mailAuthFailed, mailTimeout, mailTooLarge, mailUnavailable, mapCommandError } from "./errors.js";
import { MAIL_LIMITS, type MailEndpoint, imapOptions } from "./providers.js";
import { AppError, notFound } from "../lib/errors.js";

export type MailClient = ImapFlow;
export type MailLane = "command" | "transfer";

/** What a connection needs, read from the database before every command. */
export type AccountConnection = {
  accountId: string;
  provider: MailProvider;
  endpoint: MailEndpoint;
  user: string;
  /** Opened password: never logged, never returned. */
  password: string;
  /** The sealed secret as stored: a refusal marks the account only while this is still the stored one. */
  secret: string;
};

export type SessionDeps = {
  loadAccount(accountId: string): Promise<AccountConnection>;
  createClient(options: ImapFlowOptions): MailClient;
  markAuthError(accountId: string, code: string, secret: string): Promise<unknown>;
  gate: AuthGate;
  log: FastifyBaseLogger;
};

type Entry = {
  key: string;
  lane: MailLane;
  client?: MailClient;
  // The connection data `client` was opened with: when the account changes (password, user), it is stale.
  fingerprint?: string;
  // Set by the client's error event: over a literal or response cap imapflow closes the connection and the
  // pending command fails with a generic error.
  oversized: boolean;
  chain: Promise<unknown>;
  pending: number;
  idleTimer?: NodeJS.Timeout;
};

const fingerprintOf = (a: AccountConnection) =>
  createHash("sha256").update(JSON.stringify([a.endpoint.host, a.endpoint.port, a.endpoint.security, a.user, a.secret])).digest("hex");

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(mailTimeout()), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/** Graceful LOGOUT, bounded: a server that ignores it must not keep the socket (and the account's connection budget) open. */
function bye(client: MailClient): Promise<void> {
  const hardClose = () => {
    try {
      client.close();
    } catch {
      // already closed
    }
  };
  const timer = setTimeout(hardClose, MAIL_LIMITS.logoutMs);
  timer.unref();
  return client
    .logout()
    .catch(() => undefined)
    .finally(() => {
      clearTimeout(timer);
      hardClose();
    });
}

const sizeOf = (value: unknown, depth = 0): number => {
  if (typeof value === "string") return value.length;
  if (Buffer.isBuffer(value)) return value.length;
  if (!value || typeof value !== "object" || depth > 6) return 8;
  return (Array.isArray(value) ? value : Object.values(value)).reduce((sum: number, item) => sum + sizeOf(item, depth + 1), 16);
};

export class MailSessions {
  private readonly entries = new Map<string, Entry>();
  // Accounts being removed: work that already loaded the row must not open a connection after the removal.
  private readonly removed = new Set<string>();
  // Immutable content already read (a message under one UIDVALIDITY never changes): a navigation shortcut, not
  // a store. Few entries, short life, bounded in characters.
  private readonly memo = new Map<string, { expiresAt: number; value: unknown; size: number }>();
  private memoSize = 0;
  /** Connections opened since start (tests count reuse with it). */
  opened = 0;

  constructor(private readonly deps: SessionDeps) {}

  /** Runs `work` on the account's connection of that lane, after the lane's earlier commands. */
  run<T>(accountId: string, work: (client: MailClient, account: AccountConnection) => Promise<T>, options: { lane?: MailLane; timeoutMs?: number } = {}): Promise<T> {
    const lane = options.lane ?? "command";
    const entry = this.entryOf(accountId, lane);
    entry.pending += 1;
    const timeoutMs = options.timeoutMs ?? (lane === "command" ? MAIL_LIMITS.commandMs : MAIL_LIMITS.transferMs);
    const result = entry.chain.then(() => this.execute(accountId, entry, work, timeoutMs));
    // A failing command never blocks the chain.
    entry.chain = result
      .catch(() => undefined)
      .then(() => {
        entry.pending -= 1;
        this.release(entry);
      });
    return result;
  }

  /** Open connections right now, over every account and lane. */
  connections(): number {
    return [...this.entries.values()].filter((e) => e.client).length;
  }

  recall<T>(accountId: string, key: string): T | undefined {
    const full = `${accountId}\u0000${key}`;
    const found = this.memo.get(full);
    if (!found) return undefined;
    if (found.expiresAt <= Date.now()) {
      this.forgetMemo(full);
      return undefined;
    }
    // Most recent last: the first entry of the map is the one that leaves when it is full.
    this.memo.delete(full);
    this.memo.set(full, found);
    return found.value as T;
  }

  memorize(accountId: string, key: string, value: unknown, ttlMs = MAIL_LIMITS.memoTtlMs): void {
    const full = `${accountId}\u0000${key}`;
    this.forgetMemo(full);
    const size = sizeOf(value);
    // Reading again is cheaper than pushing everything else out.
    if (size > MAIL_LIMITS.memoMaxChars / 4) return;
    this.memo.set(full, { expiresAt: Date.now() + ttlMs, value, size });
    this.memoSize += size;
    while (this.memo.size > MAIL_LIMITS.memoEntries || this.memoSize > MAIL_LIMITS.memoMaxChars) this.forgetMemo(this.memo.keys().next().value!);
  }

  /** The account stays (the removal failed): its connections may open again. */
  allow(accountId: string): void {
    this.removed.delete(accountId);
  }

  /** Closes both lanes of the account, drops what is remembered of it and refuses new connections until `allow`. */
  forgetAccount(accountId: string): void {
    this.removed.add(accountId);
    for (const full of [...this.memo.keys()]) if (full.startsWith(`${accountId}\u0000`)) this.forgetMemo(full);
    for (const lane of ["command", "transfer"] as const) {
      const entry = this.entries.get(`${accountId}:${lane}`);
      if (entry?.client) this.drop(entry, entry.client, true);
      if (entry) this.release(entry);
    }
  }

  async closeAll(): Promise<void> {
    this.memo.clear();
    this.memoSize = 0;
    const clients = [...this.entries.values()].flatMap((entry) => {
      clearTimeout(entry.idleTimer);
      const client = entry.client;
      entry.client = undefined;
      return client ? [client] : [];
    });
    await Promise.all(clients.map(bye));
  }

  private forgetMemo(full: string): void {
    const found = this.memo.get(full);
    if (!found) return;
    this.memoSize -= found.size;
    this.memo.delete(full);
  }

  private entryOf(accountId: string, lane: MailLane): Entry {
    const key = `${accountId}:${lane}`;
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { key, lane, oversized: false, chain: Promise.resolve(), pending: 0 };
      this.entries.set(key, entry);
    }
    return entry;
  }

  // An entry with no connection and nothing queued leaves the map: an unknown account id leaves nothing behind.
  private release(entry: Entry): void {
    if (entry.pending > 0 || entry.client) return;
    clearTimeout(entry.idleTimer);
    if (this.entries.get(entry.key) === entry) this.entries.delete(entry.key);
  }

  private async execute<T>(accountId: string, entry: Entry, work: (client: MailClient, account: AccountConnection) => Promise<T>, timeoutMs: number): Promise<T> {
    clearTimeout(entry.idleTimer);
    entry.oversized = false;
    // Read before every command: a changed password, a removed account or a new auth_error applies at once,
    // even with a connection open.
    let account: AccountConnection;
    try {
      account = await this.deps.loadAccount(accountId);
    } catch (error) {
      if (entry.client) this.drop(entry, entry.client);
      throw error;
    }
    if (this.removed.has(accountId)) throw notFound("Mail account");
    if (entry.client && entry.fingerprint !== fingerprintOf(account)) this.drop(entry, entry.client);
    const client = await this.ensure(entry, account);
    try {
      const result = await withTimeout(work(client, account), timeoutMs);
      this.armIdle(entry, client);
      return result;
    } catch (error) {
      const mapped = entry.oversized || isOversized(error) ? mailTooLarge() : mapCommandError(error, account.provider);
      entry.oversized = false;
      // A timeout or an over-cap answer leaves the connection in an unknown state; a server NO/BAD keeps it.
      if (mapped.code === "MAIL_TIMEOUT" || mapped.code === "MAIL_TOO_LARGE" || !client.usable) this.drop(entry, client);
      else this.armIdle(entry, client);
      throw mapped;
    }
  }

  private async ensure(entry: Entry, account: AccountConnection): Promise<MailClient> {
    if (entry.client?.usable) return entry.client;
    if (entry.client) this.drop(entry, entry.client);
    const client = this.deps.createClient(
      imapOptions(
        account.endpoint,
        { user: account.user, pass: account.password },
        { connectionTimeout: MAIL_LIMITS.connectMs, greetingTimeout: MAIL_LIMITS.connectMs, socketTimeout: MAIL_LIMITS.socketIdleMs },
      ),
    );
    this.opened += 1;
    // Without an error listener a socket error would kill the process.
    client.on("error", (error: Error & { code?: string }) => {
      if (isOversized(error)) entry.oversized = true;
      this.deps.log.warn({ accountId: account.accountId, code: error.code }, "mail: IMAP connection error");
    });
    client.on("close", () => {
      if (entry.client !== client) return;
      clearTimeout(entry.idleTimer);
      entry.client = undefined;
      this.release(entry);
    });
    try {
      await withTimeout(client.connect(), MAIL_LIMITS.connectMs);
    } catch (error) {
      try {
        client.close();
      } catch {
        // already closed
      }
      throw await this.connectionError(error, account);
    }
    if (this.removed.has(account.accountId)) {
      client.close();
      throw notFound("Mail account");
    }
    entry.client = client;
    entry.fingerprint = fingerprintOf(account);
    this.deps.gate.recordSuccess(account.accountId, account.secret);
    return client;
  }

  private async connectionError(error: unknown, account: AccountConnection): Promise<AppError> {
    if (error instanceof AppError) return error;
    const classified = classifyImapError(error, account.provider);
    if (classified.code !== "AUTH_FAILED") return mailUnavailable(classified);
    // One refusal does not condemn the account: until confirmed, the answer is "unavailable now".
    const confirmed = this.deps.gate.recordFailure(account.accountId, account.secret);
    this.deps.log.warn(
      { accountId: account.accountId, provider: account.provider, serverResponseCode: (error as { serverResponseCode?: string }).serverResponseCode, confirmed },
      "mail: login refused by the provider",
    );
    if (!confirmed) return mailUnavailable(classified);
    await this.deps
      .markAuthError(account.accountId, classified.code, account.secret)
      .catch((markError: Error) => this.deps.log.warn({ accountId: account.accountId, err: { message: markError.message } }, "mail: marking auth_error failed"));
    return mailAuthFailed(classified);
  }

  private armIdle(entry: Entry, client: MailClient): void {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = setTimeout(
      () => {
        if (entry.client !== client) return;
        entry.client = undefined;
        void bye(client);
        this.release(entry);
      },
      entry.lane === "command" ? MAIL_LIMITS.commandIdleMs : MAIL_LIMITS.transferIdleMs,
    );
    entry.idleTimer.unref();
  }

  private drop(entry: Entry, client: MailClient, politely = false): void {
    clearTimeout(entry.idleTimer);
    if (entry.client === client) entry.client = undefined;
    if (politely) {
      void bye(client);
      return;
    }
    try {
      client.close();
    } catch {
      // already closed
    }
  }
}
