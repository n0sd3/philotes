// The checks run by the scheduler every minute: new mail in each inbox, and the self-heal of refused passwords.
import { and, asc, eq, isNull, lt, ne, or } from "drizzle-orm";
import { mailAccounts, mailSends } from "../db/schema.js";
import { publish } from "../lib/events.js";
import type { MailProvider } from "@philotes/shared";
import { probeImap } from "./probe.js";
import { MAIL_LIMITS } from "./providers.js";
import type { MailRuntime } from "./runtime.js";

/**
 * STATUS of each active inbox on the account's command lane, which reuses its open connection instead of logging
 * in every minute (about 1,440 logins a day per account: the pattern that makes providers refuse logins). One
 * event per account whose inbox changed, or on the first status after boot.
 */
export async function checkNewMail(runtime: MailRuntime, isStopped: () => boolean): Promise<void> {
  const accounts = await runtime.db
    .select({ id: mailAccounts.id, provider: mailAccounts.provider })
    .from(mailAccounts)
    .where(eq(mailAccounts.status, "active"))
    .orderBy(asc(mailAccounts.createdAt));
  for (const account of accounts) {
    if (isStopped()) return;
    if (!runtime.endpoints(account.provider)) continue;
    const status = await runtime.sessions
      .run(account.id, (client) => client.status("INBOX", { messages: true, unseen: true, uidNext: true, uidValidity: true }))
      .catch((error: { code?: string; details?: { code?: string } }) => {
        runtime.log.debug({ accountId: account.id, code: error.code, detail: error.details?.code }, "mail: inbox status failed");
        return null;
      });
    // `false`: the server refused the STATUS; nothing is known, so nothing changes.
    if (!status) continue;
    runtime.noteStatus(account.id, "INBOX", status.unseen ?? null);
    const key = [status.messages, status.unseen, status.uidNext, String(status.uidValidity)].join(":");
    if (runtime.inboxStatus.get(account.id) === key) continue;
    runtime.inboxStatus.set(account.id, key);
    publish({ type: "mail", accountId: account.id });
  }
}

/**
 * A refused account is tried again now and then with a login that only verifies, using the stored password: Gmail
 * and iCloud also refuse during temporary blocks, so the account comes back by itself without the owner typing
 * the right password again. One try per account per interval (in memory: after a restart the first tick tries).
 */
export async function selfHeal(runtime: MailRuntime, isStopped: () => boolean): Promise<void> {
  const accounts = await runtime.db
    .select()
    .from(mailAccounts)
    .where(and(eq(mailAccounts.status, "auth_error"), or(isNull(mailAccounts.lastErrorCode), ne(mailAccounts.lastErrorCode, "SECRET_UNREADABLE"))));
  for (const account of accounts) {
    if (isStopped()) return;
    const at = runtime.now();
    if (at - (runtime.healTriedAt.get(account.id) ?? -Infinity) < MAIL_LIMITS.recheckMs) continue;
    const endpoints = runtime.endpoints(account.provider);
    if (!endpoints) continue;
    runtime.healTriedAt.set(account.id, at);
    let password: string;
    try {
      password = runtime.secrets.open(account.secret);
    } catch {
      continue;
    }
    const probe = await probeImap(runtime.connectors, account.provider as MailProvider, endpoints.imap, [account.imapUser], password);
    if (probe.ok) await runtime.clearAuthError(account.id, account.secret);
    else runtime.log.info({ accountId: account.id, code: probe.code }, "mail: refused account still refused");
  }
}

export async function purgeSends(runtime: MailRuntime, now: Date): Promise<void> {
  await runtime.db.delete(mailSends).where(lt(mailSends.createdAt, new Date(now.getTime() - MAIL_LIMITS.sendRetentionDays * 86_400_000)));
}

/** The whole job within its budget; what does not fit waits for the next tick. */
export async function runMailWatch(runtime: MailRuntime, now: Date): Promise<void> {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const isStopped = () => stopped;
  const work = (async () => {
    await checkNewMail(runtime, isStopped);
    await selfHeal(runtime, isStopped);
    if (!isStopped()) await purgeSends(runtime, now);
  })();
  // Past the budget the work goes on alone; its failure then is only logged by the sessions.
  work.catch(() => undefined);
  const budget = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      stopped = true;
      resolve();
    }, MAIL_LIMITS.watchBudgetMs);
  });
  try {
    await Promise.race([work, budget]);
  } finally {
    clearTimeout(timer);
    stopped = true;
  }
}
