// Mail service: accounts, folders, messages, actions, a person's e-mail and the address-to-person lookup.
// Everything about a mailbox is read live through the sessions; only the accounts are rows.
import type {
  MailAccount,
  MailAccountCreateInput,
  MailAccountList,
  MailAccountPasswordInput,
  MailAttachment,
  MailDeleteResult,
  MailFlagsResult,
  MailFolderList,
  MailLoginTest,
  MailMessage,
  MailMessageListParams,
  MailMessagePage,
  MailMoveInput,
  MailMoveResult,
  MailPersonLink,
  MailProvider,
  MailUnread,
  PersonMailItem,
  PersonMailList,
  PersonMailParams,
} from "@philotes/shared";
import type { mailFlagsInputSchema } from "@philotes/shared";
import type { z } from "zod";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { SearchObject } from "imapflow";
import type { Db } from "../../db/client.js";
import { mailAccounts, people, personContactPoints } from "../../db/schema.js";
import { AppError, isUniqueViolation, notFound, validationError } from "../../lib/errors.js";
import { publish } from "../../lib/events.js";
import { mailNotFound, mailTooLarge } from "../../mail/errors.js";
import {
  assertCommandOk,
  assertLeftSource,
  assertSafeToRemove,
  assertUidValidity,
  decodeFolderId,
  findFolderByPath,
  findRoleFolder,
  folderCounts,
  listFolders,
  roleFolders,
} from "../../mail/folders.js";
import { LIST_QUERY, collectAttachmentParts, fetchRows, pageRange, toAddresses, toListItem } from "../../mail/messageView.js";
import { probeImap, probeSmtp } from "../../mail/probe.js";
import { MAIL_LIMITS, imapUserCandidates } from "../../mail/providers.js";
import { type MessageContent, readMessageContent } from "../../mail/readContent.js";
import { type MailAccountRow, type MailRuntime, accountAuthError, providerUnavailable } from "../../mail/runtime.js";
import type { MailClient } from "../../mail/sessions.js";

// ---- accounts ----

export const toAccount = (row: MailAccountRow): MailAccount => ({
  id: row.id,
  provider: row.provider as MailProvider,
  address: row.address,
  status: row.status as MailAccount["status"],
  lastErrorCode: row.lastErrorCode as MailAccount["lastErrorCode"],
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

async function accountRow(db: Db, id: string): Promise<MailAccountRow> {
  const [row] = await db.select().from(mailAccounts).where(eq(mailAccounts.id, id));
  if (!row) throw notFound("Mail account");
  return row;
}

const accountExists = () => new AppError(409, "MAIL_ACCOUNT_EXISTS", "This address is already connected");
const loginFailed = (test: MailLoginTest) => new AppError(400, "MAIL_LOGIN_FAILED", "The provider did not accept the login", { test });

export async function listAccounts(mail: MailRuntime): Promise<MailAccountList> {
  const rows = await mail.db.select().from(mailAccounts).orderBy(asc(mailAccounts.createdAt), asc(mailAccounts.id));
  return { items: rows.map(toAccount), providers: mail.providers() };
}

/** IMAP (through the user candidates) and SMTP in parallel; both must pass. */
async function testLogin(mail: MailRuntime, provider: MailProvider, address: string, imapUsers: string[], password: string) {
  const endpoints = mail.endpoints(provider);
  if (!endpoints) throw providerUnavailable();
  const [imap, smtp] = await Promise.all([
    probeImap(mail.connectors, provider, endpoints.imap, imapUsers, password),
    probeSmtp(mail.connectors, provider, endpoints.smtp, address, password),
  ]);
  const test: MailLoginTest = { imap: { ok: imap.ok, code: imap.code, hint: imap.hint }, smtp };
  return { test, imapUser: imap.user, ok: imap.ok && smtp.ok };
}

export async function addAccount(mail: MailRuntime, input: MailAccountCreateInput): Promise<MailAccount> {
  const address = input.address.toLowerCase();
  if (!mail.endpoints(input.provider)) throw validationError("provider", "This provider is not offered by this installation");
  if ((await mail.db.$count(mailAccounts, eq(mailAccounts.address, address))) > 0) throw accountExists();
  const { test, imapUser, ok } = await testLogin(mail, input.provider, address, imapUserCandidates(input.provider, address), input.password);
  if (!ok || !imapUser) throw loginFailed(test);
  try {
    const [row] = await mail.db
      .insert(mailAccounts)
      .values({ provider: input.provider, address, imapUser, secret: mail.secrets.seal(input.password) })
      .returning();
    publish({ type: "mail", accountId: row!.id });
    return toAccount(row!);
  } catch (error) {
    if (isUniqueViolation(error, "mail_accounts_address_key")) throw accountExists();
    throw error;
  }
}

export async function updatePassword(mail: MailRuntime, id: string, input: MailAccountPasswordInput): Promise<MailAccount> {
  const row = await accountRow(mail.db, id);
  const provider = row.provider as MailProvider;
  const { test, imapUser, ok } = await testLogin(mail, provider, row.address, imapUserCandidates(provider, row.address), input.password);
  if (!ok || !imapUser) throw loginFailed(test);
  const [updated] = await mail.db
    .update(mailAccounts)
    .set({ secret: mail.secrets.seal(input.password), imapUser, status: "active", lastErrorCode: null })
    .where(eq(mailAccounts.id, id))
    .returning();
  if (!updated) throw notFound("Mail account");
  mail.gate.forget(id);
  publish({ type: "mail", accountId: id });
  return toAccount(updated);
}

/** The stored password with the stored user. Never counts toward the gate; a pass heals an auth_error account. */
export async function testAccount(mail: MailRuntime, id: string): Promise<MailLoginTest> {
  const row = await accountRow(mail.db, id);
  const provider = row.provider as MailProvider;
  if (!mail.endpoints(provider)) throw providerUnavailable();
  let password: string;
  try {
    password = mail.secrets.open(row.secret);
  } catch {
    await mail.markAuthError(row.id, "SECRET_UNREADABLE", row.secret);
    throw accountAuthError("SECRET_UNREADABLE");
  }
  const { test } = await testLogin(mail, provider, row.address, [row.imapUser], password);
  if (test.imap.ok) {
    // An active account has no auth_error row to heal, but a streak of earlier refusals must not carry over.
    mail.gate.recordSuccess(row.id, row.secret);
    await mail.clearAuthError(row.id, row.secret);
  }
  return test;
}

export async function removeAccount(mail: MailRuntime, id: string): Promise<void> {
  await accountRow(mail.db, id);
  mail.forgetAccount(id);
  try {
    await mail.db.delete(mailAccounts).where(eq(mailAccounts.id, id));
  } catch (error) {
    mail.sessions.allow(id);
    throw error;
  }
  publish({ type: "mail", accountId: id });
}

// ---- folders and messages ----

const statusNote = (mail: MailRuntime, accountId: string) => (path: string, unseen: number | null) => mail.noteStatus(accountId, path, unseen);

export async function folderList(mail: MailRuntime, accountId: string): Promise<MailFolderList> {
  const items = await mail.sessions.run(accountId, (client) => listFolders(client, statusNote(mail, accountId)));
  return { items };
}

async function openReadOnly(client: MailClient, path: string) {
  try {
    return await client.mailboxOpen(path, { readOnly: true });
  } catch (error) {
    if ((error as { mailboxMissing?: boolean }).mailboxMissing) throw mailNotFound("folder");
    throw error;
  }
}

async function openWritable(client: MailClient, path: string) {
  try {
    return await client.mailboxOpen(path);
  } catch (error) {
    if ((error as { mailboxMissing?: boolean }).mailboxMissing) throw mailNotFound("folder");
    throw error;
  }
}

export async function listMessages(mail: MailRuntime, accountId: string, folderId: string, params: MailMessageListParams): Promise<MailMessagePage> {
  const path = decodeFolderId(folderId);
  return mail.sessions.run(accountId, async (client) => {
    const box = await openReadOnly(client, path);
    const uidValidity = String(box.uidValidity);
    if (params.q) return searchPage(client, folderId, uidValidity, box.exists, params);
    const range = pageRange(box.exists, params.before, params.limit);
    if (!range) return { folderId, uidValidity, total: box.exists, items: [], nextBefore: null };
    const rows = await fetchRows(client, `${range.from}:${range.to}`);
    return { folderId, uidValidity, total: box.exists, items: rows.map(toListItem), nextBefore: range.nextBefore };
  });
}

/** SEARCH TEXT in windows of sequence numbers from the end, so a huge folder is never searched whole in one command. */
async function searchPage(client: MailClient, folderId: string, uidValidity: string, exists: number, params: MailMessageListParams & { q?: string }): Promise<MailMessagePage> {
  const pageSize = Math.min(params.limit, MAIL_LIMITS.searchPage);
  let to = params.before === undefined ? exists : Math.min(params.before - 1, exists);
  const matches: number[] = [];
  let windows = 0;
  while (to >= 1 && matches.length < pageSize && windows < MAIL_LIMITS.searchWindows) {
    const from = Math.max(1, to - MAIL_LIMITS.searchWindow + 1);
    // An object: imapflow quotes the text; it is never assembled as command text.
    const found = await client.search({ seq: `${from}:${to}`, text: params.q }, { uid: false });
    if (!Array.isArray(found)) throw new AppError(502, "MAIL_COMMAND_FAILED", "The mail server refused the command");
    matches.push(...found.filter((seq) => seq >= from && seq <= to).sort((a, b) => b - a));
    windows += 1;
    to = from - 1;
  }
  const page = matches.slice(0, pageSize);
  const scannedAll = to < 1 && matches.length <= pageSize;
  const nextBefore = matches.length > pageSize ? page[page.length - 1]! : to >= 1 ? to + 1 : null;
  const rows = page.length ? await fetchRows(client, page.join(",")) : [];
  return {
    folderId,
    uidValidity,
    total: scannedAll && params.before === undefined ? matches.length : null,
    items: rows.map(toListItem),
    nextBefore,
  };
}

/** Each address that is the e-mail contact point of exactly one person outside the trash. */
export async function peopleByAddress(db: Db, addresses: string[]): Promise<MailPersonLink[]> {
  const wanted = [...new Set(addresses.map((a) => a.trim().toLowerCase()).filter(Boolean))];
  if (!wanted.length) return [];
  const address = sql<string>`lower(trim(${personContactPoints.value}))`;
  const rows = await db
    .selectDistinct({ address, personId: people.id, displayName: people.displayName })
    .from(personContactPoints)
    .innerJoin(people, eq(people.id, personContactPoints.personId))
    .where(and(eq(personContactPoints.kind, "email"), isNull(people.deletedAt), inArray(address, wanted)));
  const byAddress = new Map<string, MailPersonLink[]>();
  for (const row of rows) byAddress.set(row.address, [...(byAddress.get(row.address) ?? []), row]);
  return wanted.flatMap((a) => {
    const found = byAddress.get(a);
    return found?.length === 1 ? [found[0]!] : [];
  });
}

const contentKey = (path: string, uidValidity: string, uid: number) => `message\u0000${path}\u0000${uidValidity}\u0000${uid}`;
const contentSize = (content: MessageContent) => content.text.length + content.html.length;

export async function getMessage(mail: MailRuntime, accountId: string, folderId: string, uidValidity: string, uid: number): Promise<MailMessage> {
  const path = decodeFolderId(folderId);
  const message = await mail.sessions.run(accountId, async (client) => {
    const box = await openReadOnly(client, path);
    assertUidValidity(box, uidValidity);
    const meta = await client.fetchOne(String(uid), { ...LIST_QUERY, headers: ["references", "in-reply-to"] }, { uid: true });
    if (!meta) throw mailNotFound("message");
    if ((meta.size ?? 0) > MAIL_LIMITS.messageMaxBytes) throw mailTooLarge(meta.size);
    const key = contentKey(path, uidValidity, uid);
    let content = mail.sessions.recall<MessageContent>(accountId, key);
    if (!content) {
      content = await readMessageContent(client, meta);
      if (contentSize(content) <= MAIL_LIMITS.memoMessageMaxChars) mail.sessions.memorize(accountId, key, content);
    }
    const embedded = new Set(content.embeddedIds);
    const attachments: MailAttachment[] = collectAttachmentParts(meta.bodyStructure).map((part) => ({
      part: part.part,
      filename: part.filename,
      contentType: part.contentType,
      size: part.size,
      inline: part.inline,
      embedded: Boolean(part.contentId && embedded.has(part.contentId)),
    }));
    const item = toListItem(meta);
    return {
      ...item,
      folderId,
      uidValidity,
      bcc: toAddresses(meta.envelope?.bcc),
      replyTo: content.replyTo.length ? content.replyTo : toAddresses(meta.envelope?.replyTo),
      text: content.text,
      html: content.html,
      remoteImageCount: content.remoteImageCount,
      truncated: content.truncated,
      attachments,
      people: [] as MailPersonLink[],
    };
  });
  const addresses = [message.from?.address ?? "", ...message.to.map((a) => a.address), ...message.cc.map((a) => a.address), ...message.replyTo.map((a) => a.address)];
  return { ...message, people: await peopleByAddress(mail.db, addresses) };
}

// ---- actions ----

const FLAG_NAMES = { seen: "\\Seen", flagged: "\\Flagged" } as const;
const uidSet = (uids: number[]) => [...new Set(uids)].join(",");

export async function updateFlags(mail: MailRuntime, accountId: string, folderId: string, input: z.output<typeof mailFlagsInputSchema>): Promise<MailFlagsResult> {
  const path = decodeFolderId(folderId);
  return mail.sessions.run(accountId, async (client) => {
    assertUidValidity(await openWritable(client, path), input.uidValidity);
    const range = uidSet(input.uids);
    if (input.add.length) assertCommandOk(await client.messageFlagsAdd(range, input.add.map((f) => FLAG_NAMES[f]), { uid: true }));
    if (input.remove.length) assertCommandOk(await client.messageFlagsRemove(range, input.remove.map((f) => FLAG_NAMES[f]), { uid: true }));
    return { updated: new Set(input.uids).size, counts: await folderCounts(client, [path], statusNote(mail, accountId)) };
  });
}

export async function moveMessages(mail: MailRuntime, accountId: string, folderId: string, input: MailMoveInput): Promise<MailMoveResult> {
  const path = decodeFolderId(folderId);
  const targetPath = "folderId" in input.to ? decodeFolderId(input.to.folderId) : null;
  if (targetPath === path) throw validationError("to", "The destination is the folder the messages are in");
  return mail.sessions.run(accountId, async (client) => {
    await findFolderByPath(client, path);
    const destination = targetPath !== null ? await findFolderByPath(client, targetPath) : await findRoleFolder(client, (input.to as { role: string }).role);
    if (destination.path === path) throw validationError("to", "The destination is the folder the messages are in");
    assertUidValidity(await openWritable(client, path), input.uidValidity);
    assertSafeToRemove(client, { needsMove: true });
    const uids = [...new Set(input.uids)];
    assertCommandOk(await client.messageMove(uids.join(","), destination.path, { uid: true }));
    await assertLeftSource(client, uids);
    return {
      moved: uids.length,
      destination: { folderId: destination.id, role: destination.role },
      counts: await folderCounts(client, [path, destination.path], statusNote(mail, accountId)),
    };
  });
}

/** To the trash; from the trash itself, for good (UID EXPUNGE only, never the global one). */
export async function deleteMessages(mail: MailRuntime, accountId: string, folderId: string, input: { uidValidity: string; uids: number[] }): Promise<MailDeleteResult> {
  const path = decodeFolderId(folderId);
  return mail.sessions.run(accountId, async (client) => {
    const source = await findFolderByPath(client, path);
    const uids = [...new Set(input.uids)];
    if (source.role === "trash") {
      assertUidValidity(await openWritable(client, path), input.uidValidity);
      assertSafeToRemove(client, { needsMove: false });
      assertCommandOk(await client.messageDelete(uids.join(","), { uid: true }));
      return { deleted: uids.length, permanent: true, counts: await folderCounts(client, [path], statusNote(mail, accountId)) };
    }
    const trash = await findRoleFolder(client, "trash");
    assertUidValidity(await openWritable(client, path), input.uidValidity);
    assertSafeToRemove(client, { needsMove: true });
    assertCommandOk(await client.messageMove(uids.join(","), trash.path, { uid: true }));
    await assertLeftSource(client, uids);
    return { deleted: uids.length, permanent: false, counts: await folderCounts(client, [path, trash.path], statusNote(mail, accountId)) };
  });
}

// ---- a person's e-mail ----

async function personAddresses(db: Db, personId: string): Promise<string[]> {
  const [person] = await db.select({ id: people.id }).from(people).where(and(eq(people.id, personId), isNull(people.deletedAt)));
  if (!person) throw notFound("Person");
  const address = sql<string>`lower(trim(${personContactPoints.value}))`;
  const rows = await db
    .selectDistinct({ address })
    .from(personContactPoints)
    .where(and(eq(personContactPoints.personId, personId), eq(personContactPoints.kind, "email")))
    .orderBy(address)
    .limit(MAIL_LIMITS.personAddresses);
  return rows.map((r) => r.address).filter(Boolean);
}

const PERSON_ROLES: Record<MailProvider, Array<"all" | "inbox" | "sent" | "archive">> = {
  gmail: ["all"],
  icloud: ["inbox", "sent", "archive"],
  dev: ["inbox", "sent", "archive"],
};

type PersonRow = PersonMailItem & { sortAt: number };

async function searchAccountForPerson(client: MailClient, accountId: string, provider: MailProvider, addresses: string[], limit: number, today: Date): Promise<PersonRow[]> {
  const folders = (await roleFolders(client)).filter((f) => (PERSON_ROLES[provider] as string[]).includes(f.role));
  const since = new Date(today.getTime() - MAIL_LIMITS.personWindowDays * 86_400_000);
  const either: SearchObject[] = addresses.flatMap((address) => [{ from: address }, { to: address }, { cc: address }]);
  const criteria: SearchObject = either.length === 1 ? { since, ...either[0] } : { since, or: either };
  const own = new Set(addresses);
  const found: PersonRow[] = [];
  for (const folder of folders) {
    const box = await openReadOnly(client, folder.path);
    if (!box.exists) continue;
    const uids = await client.search(criteria, { uid: true });
    if (!Array.isArray(uids)) throw new AppError(502, "MAIL_COMMAND_FAILED", "The mail server refused the command");
    const newest = uids.sort((a, b) => b - a).slice(0, limit);
    if (!newest.length) continue;
    for (const row of await fetchRows(client, newest.join(","), { uid: true })) {
      const item = toListItem(row);
      const date = item.date ?? (row.internalDate ? new Date(row.internalDate).toISOString() : null);
      found.push({
        accountId,
        folderId: folder.id,
        folderRole: folder.role,
        uidValidity: String(box.uidValidity),
        uid: item.uid,
        subject: item.subject,
        from: item.from,
        to: item.to,
        date: item.date,
        seen: item.seen,
        hasAttachments: item.hasAttachments,
        direction: item.from && own.has(item.from.address) ? "in" : "out",
        sortAt: date ? Date.parse(date) : 0,
      });
    }
  }
  return found;
}

export async function personMail(mail: MailRuntime, personId: string, params: PersonMailParams): Promise<PersonMailList> {
  const addresses = await personAddresses(mail.db, personId);
  if (!addresses.length) return { items: [], failures: [] };
  const accounts = await mail.db.select().from(mailAccounts).orderBy(asc(mailAccounts.createdAt));
  const failures: PersonMailList["failures"] = [];
  const results = await Promise.all(
    accounts.map(async (account): Promise<PersonRow[]> => {
      if (account.status !== "active") {
        failures.push({ accountId: account.id, code: "MAIL_ACCOUNT_AUTH_ERROR" });
        return [];
      }
      const key = `person\u0000${[...addresses].sort().join(",")}\u0000${params.limit}`;
      const remembered = mail.sessions.recall<PersonRow[]>(account.id, key);
      if (remembered) return remembered;
      try {
        const rows = await mail.sessions.run(account.id, (client) =>
          searchAccountForPerson(client, account.id, account.provider as MailProvider, addresses, params.limit, new Date(mail.now())),
        );
        mail.sessions.memorize(account.id, key, rows, MAIL_LIMITS.personMemoMs);
        return rows;
      } catch (error) {
        failures.push({ accountId: account.id, code: error instanceof AppError ? error.code : "MAIL_UNAVAILABLE" });
        return [];
      }
    }),
  );
  const items = results
    .flat()
    .sort((a, b) => b.sortAt - a.sortAt)
    .slice(0, params.limit)
    .map(({ sortAt: _sortAt, ...item }) => item);
  return { items, failures };
}

// ---- unread ----

export async function unread(mail: MailRuntime): Promise<MailUnread> {
  const rows = await mail.db.select({ id: mailAccounts.id }).from(mailAccounts).where(eq(mailAccounts.status, "active")).orderBy(asc(mailAccounts.createdAt));
  const accounts = rows.map((row) => ({ accountId: row.id, unseen: mail.unread.get(row.id) ?? null }));
  return { total: accounts.reduce((sum, a) => sum + (a.unseen ?? 0), 0), accounts };
}
