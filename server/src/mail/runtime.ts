// What the mail code keeps while the server runs: the sessions, the auth gate and a few small maps in memory.
// Nothing of a mailbox is stored in the database.
import type { MailProvider } from "@philotes/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Db } from "../db/client.js";
import { mailAccounts } from "../db/schema.js";
import { AppError, notFound } from "../lib/errors.js";
import { publish } from "../lib/events.js";
import type { SecretBox } from "../lib/secretBox.js";
import { type AuthGate, createAuthGate } from "./authGate.js";
import { MAIL_LIMITS, type MailConnectors, type MailDevEndpoints, defaultConnectors, endpointsFor } from "./providers.js";
import { MailSessions } from "./sessions.js";

export type MailAccountRow = typeof mailAccounts.$inferSelect;

export const accountAuthError = (lastErrorCode?: string) =>
  new AppError(409, "MAIL_ACCOUNT_AUTH_ERROR", "The provider refused the saved password of this account", lastErrorCode ? { lastErrorCode } : undefined);
export const providerUnavailable = () => new AppError(409, "MAIL_PROVIDER_UNAVAILABLE", "This provider is not offered by this installation");

export type MailRuntimeOptions = {
  db: Db;
  secrets: SecretBox;
  log: FastifyBaseLogger;
  mailDev: MailDevEndpoints | null;
  connectors?: MailConnectors;
  now?: () => number;
};

export class MailRuntime {
  readonly db: Db;
  readonly secrets: SecretBox;
  readonly log: FastifyBaseLogger;
  readonly mailDev: MailDevEndpoints | null;
  readonly connectors: MailConnectors;
  readonly now: () => number;
  readonly gate: AuthGate;
  readonly sessions: MailSessions;
  /** Unread messages of each account's inbox, as every STATUS of INBOX last said. */
  readonly unread = new Map<string, number | null>();
  /** The new-mail job's last inbox status per account. */
  readonly inboxStatus = new Map<string, string>();
  /** The self-heal check's last try per account. */
  readonly healTriedAt = new Map<string, number>();
  /** Sends in flight (each may hold its attachments in memory). */
  sending = 0;

  constructor(options: MailRuntimeOptions) {
    this.db = options.db;
    this.secrets = options.secrets;
    this.log = options.log;
    this.mailDev = options.mailDev;
    this.connectors = options.connectors ?? defaultConnectors;
    this.now = options.now ?? Date.now;
    this.gate = createAuthGate(this.now);
    this.sessions = new MailSessions({
      loadAccount: async (accountId) => {
        const { row, endpoints, password } = await this.openAccount(accountId);
        return { accountId, provider: row.provider as MailProvider, endpoint: endpoints.imap, user: row.imapUser, password, secret: row.secret };
      },
      createClient: (options) => this.connectors.createImapClient(options),
      markAuthError: (accountId, code, secret) => this.markAuthError(accountId, code, secret),
      gate: this.gate,
      log: this.log,
    });
  }

  providers(): MailProvider[] {
    return this.mailDev ? ["icloud", "gmail", "dev"] : ["icloud", "gmail"];
  }

  endpoints(provider: string) {
    return endpointsFor(provider as MailProvider, this.mailDev);
  }

  /** The account ready for the provider: active, offered, and with a password that can be opened. */
  async openAccount(accountId: string) {
    const [row] = await this.db.select().from(mailAccounts).where(eq(mailAccounts.id, accountId));
    if (!row) throw notFound("Mail account");
    if (row.status === "auth_error") throw accountAuthError();
    const endpoints = this.endpoints(row.provider);
    if (!endpoints) throw providerUnavailable();
    let password: string;
    try {
      password = this.secrets.open(row.secret);
    } catch {
      // SECRET_KEY changed: nothing to ask the provider until the owner types the password again.
      await this.markAuthError(row.id, "SECRET_UNREADABLE", row.secret);
      throw accountAuthError("SECRET_UNREADABLE");
    }
    return { row, endpoints, password };
  }

  /** Marks only while the account is active with the very secret that failed: a password changed meanwhile is never marked. */
  async markAuthError(accountId: string, code: string, secret: string): Promise<boolean> {
    const marked = await this.db
      .update(mailAccounts)
      .set({ status: "auth_error", lastErrorCode: code })
      .where(and(eq(mailAccounts.id, accountId), eq(mailAccounts.status, "active"), eq(mailAccounts.secret, secret)))
      .returning({ id: mailAccounts.id });
    if (!marked.length) return false;
    this.log.warn({ accountId, code }, "mail: account marked auth_error");
    publish({ type: "mail", accountId });
    return true;
  }

  /** Back to active after a login with the secret that is still stored (same guard as marking). */
  async clearAuthError(accountId: string, secret: string): Promise<boolean> {
    const cleared = await this.db
      .update(mailAccounts)
      .set({ status: "active", lastErrorCode: null })
      .where(and(eq(mailAccounts.id, accountId), eq(mailAccounts.status, "auth_error"), eq(mailAccounts.secret, secret)))
      .returning({ id: mailAccounts.id });
    if (!cleared.length) return false;
    this.gate.forget(accountId);
    this.log.info({ accountId }, "mail: account active again");
    publish({ type: "mail", accountId });
    return true;
  }

  /** Every STATUS of INBOX the server makes keeps the unread count of that account. */
  noteStatus(accountId: string, path: string, unseen: number | null): void {
    if (path.toUpperCase() === "INBOX") this.unread.set(accountId, unseen);
  }

  forgetAccount(accountId: string): void {
    this.sessions.forgetAccount(accountId);
    this.gate.forget(accountId);
    this.unread.delete(accountId);
    this.inboxStatus.delete(accountId);
    this.healTriedAt.delete(accountId);
  }

  /** A slot for one send, or null when the cap is reached. */
  takeSendSlot(): (() => void) | null {
    if (this.sending >= MAIL_LIMITS.sendsInFlight) return null;
    this.sending += 1;
    let released = false;
    return () => {
      if (!released) this.sending -= 1;
      released = true;
    };
  }

  closeAll(): Promise<void> {
    return this.sessions.closeAll();
  }
}

export const createMailRuntime = (options: MailRuntimeOptions) => new MailRuntime(options);
