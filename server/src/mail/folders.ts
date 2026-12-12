// Folders: ids, roles and the checks every action that changes a mailbox goes through. Every action works by
// UID inside one folder and fails closed: a changed UIDVALIDITY, a capability whose absence would make the
// command more destructive than asked, or a role the account does not have.
import type { MailFolder, MailFolderCount, MailFolderRole } from "@philotes/shared";
import { AppError, notFound } from "../lib/errors.js";
import { normalizeForSearch } from "../lib/text.js";
import { mailCommandFailed, mailNotFound, uidValidityChanged, unsupportedOperation } from "./errors.js";
import { MAIL_LIMITS } from "./providers.js";
import type { MailClient } from "./sessions.js";

// ---- ids ----

/** A folder path travels as base64url of its UTF-8 text. */
export const encodeFolderId = (path: string) => Buffer.from(path, "utf8").toString("base64url");

/** The path of a folder id; a malformed one is an unknown id (404), as for every id. */
export function decodeFolderId(id: string): string {
  if (!/^[A-Za-z0-9_-]{1,700}$/.test(id)) throw notFound("Folder");
  const bytes = Buffer.from(id, "base64url");
  const path = bytes.toString("utf8");
  // The path becomes an argument of SELECT: no control characters, no invalid UTF-8.
  if (!path || path.length > 500 || /\p{Cc}/u.test(path) || !Buffer.from(path, "utf8").equals(bytes)) throw notFound("Folder");
  return path;
}

// ---- roles ----

// SPECIAL-USE (RFC 6154) decides; the exact last path segment is the fallback, compared without accents or
// case, never as a substring ("Sent Jokes" is not Sent).
const SPECIAL_USE: Record<string, MailFolderRole> = {
  "\\inbox": "inbox",
  "\\sent": "sent",
  "\\drafts": "drafts",
  "\\trash": "trash",
  "\\junk": "junk",
  "\\archive": "archive",
  "\\all": "all",
  "\\flagged": "flagged",
  "\\important": "important",
};

const NAMES: Partial<Record<MailFolderRole, string[]>> = {
  sent: [
    "Sent", "Sent Messages", "Sent Items", "Sent Mail", "Enviados", "Itens Enviados", "E-mails enviados", "Mensagens Enviadas",
    "Enviadas", "Elementos enviados", "Envoyés", "Éléments envoyés", "Gesendet", "Gesendete Elemente", "Posta inviata", "Inviati",
  ],
  trash: [
    "Trash", "Deleted Messages", "Deleted Items", "Bin", "Lixeira", "Itens Excluídos", "Excluídos", "Itens Apagados", "Papelera",
    "Elementos eliminados", "Corbeille", "Éléments supprimés", "Papierkorb", "Gelöschte Elemente", "Cestino", "Posta eliminata",
  ],
  junk: [
    "Junk", "Spam", "Junk E-mail", "Junk Email", "Bulk Mail", "Lixo Eletrônico", "Correo no deseado", "Correo basura", "Indésirables",
    "Courrier indésirable", "Spam-Ordner", "Posta indesiderata",
  ],
  drafts: ["Drafts", "Rascunhos", "Borradores", "Brouillons", "Entwürfe", "Bozze"],
  archive: ["Archive", "Archives", "Arquivo", "Arquivos", "Archivo", "Archiv", "Archivio"],
};

const BY_NAME = new Map<string, MailFolderRole>(
  Object.entries(NAMES).flatMap(([role, names]) => names.map((name) => [normalizeForSearch(name), role as MailFolderRole] as const)),
);

export type FolderRow = { path: string; delimiter?: string | null; specialUse?: string | null };

const lastSegment = (row: FolderRow) => row.path.split(row.delimiter || "/").pop() || row.path;
const isInbox = (path: string) => path.toUpperCase() === "INBOX";

/**
 * Roles of the whole set of folders. A role some folder declares by SPECIAL-USE is never given by name to
 * another folder; two folders that are the trash only by name are ambiguous and neither is the trash, so
 * "delete for good" never lands in a guessed folder.
 */
export function resolveFolderRoles(rows: FolderRow[]): MailFolderRole[] {
  const declared = rows.map((row) => (row.specialUse ? SPECIAL_USE[row.specialUse.toLowerCase()] : undefined));
  const declaredRoles = new Set(declared.filter(Boolean));
  const roles = rows.map((row, i): MailFolderRole => {
    if (isInbox(row.path)) return "inbox";
    if (declared[i]) return declared[i]!;
    const byName = BY_NAME.get(normalizeForSearch(lastSegment(row))) ?? "other";
    return declaredRoles.has(byName) ? "other" : byName;
  });
  const trashByName = roles.flatMap((role, i) => (role === "trash" && !declared[i] ? [i] : []));
  if (trashByName.length > 1) for (const i of trashByName) roles[i] = "other";
  return roles;
}

const ORDER: Record<MailFolderRole, number> = { inbox: 0, drafts: 1, sent: 2, junk: 3, trash: 4, archive: 5, all: 6, flagged: 7, important: 8, other: 9 };

export const sortFolders = <T extends { path: string; role: MailFolderRole }>(folders: T[]): T[] =>
  [...folders].sort((a, b) => ORDER[a.role] - ORDER[b.role] || a.path.localeCompare(b.path, undefined, { sensitivity: "base" }));

// ---- folders of a connection ----

export type RoleFolder = { id: string; path: string; name: string; role: MailFolderRole };

// The list changes rarely: kept per connection for a minute, so move and delete (source and trash) list once.
// A new connection starts empty.
const folderLists = new WeakMap<MailClient, { expiresAt: number; folders: RoleFolder[] }>();

export async function roleFolders(client: MailClient): Promise<RoleFolder[]> {
  const cached = folderLists.get(client);
  if (cached && cached.expiresAt > Date.now()) return cached.folders;
  const rows = (await client.list()).filter((row) => !row.flags?.has("\\Noselect") && !row.flags?.has("\\NonExistent"));
  const roles = resolveFolderRoles(rows);
  const folders = rows.map((row, i) => ({ id: encodeFolderId(row.path), path: row.path, name: row.name || lastSegment(row), role: roles[i]! }));
  folderLists.set(client, { expiresAt: Date.now() + MAIL_LIMITS.folderListMs, folders });
  return folders;
}

/** The folder list with counts. Counts go to every folder up to the cap, otherwise only to folders with a role. */
export async function listFolders(client: MailClient, onStatus: (path: string, unseen: number | null) => void): Promise<MailFolder[]> {
  folderLists.delete(client);
  const kept = sortFolders(await roleFolders(client)).slice(0, MAIL_LIMITS.foldersMax);
  const counted = kept.length <= MAIL_LIMITS.foldersCounted ? kept : kept.filter((f) => f.role !== "other").slice(0, MAIL_LIMITS.foldersCounted);
  const counts = new Map((await folderCounts(client, counted.map((f) => f.path), onStatus)).map((c) => [c.folderId, c]));
  return kept.map(({ id, path, name, role }) => ({ id, path, name, role, messages: counts.get(id)?.messages ?? null, unseen: counts.get(id)?.unseen ?? null }));
}

/** Counts of the folders an action touched. Best effort, in series: a failed or refused STATUS leaves the folder out. */
export async function folderCounts(client: MailClient, paths: string[], onStatus: (path: string, unseen: number | null) => void): Promise<MailFolderCount[]> {
  const counts: MailFolderCount[] = [];
  for (const path of new Set(paths)) {
    const status = await client.status(path, { messages: true, unseen: true }).catch(() => false as const);
    if (!status) continue;
    onStatus(path, status.unseen ?? null);
    counts.push({ folderId: encodeFolderId(path), messages: status.messages ?? null, unseen: status.unseen ?? null });
  }
  return counts;
}

/** Destinations by role; "archive" falls back to All Mail (Gmail: leaving the inbox is archiving). */
const ROLE_ORDER: Record<string, MailFolderRole[]> = { archive: ["archive", "all"], trash: ["trash"], junk: ["junk"], inbox: ["inbox"], sent: ["sent"] };

export async function findRoleFolder(client: MailClient, role: string): Promise<RoleFolder> {
  const folders = await roleFolders(client);
  for (const wanted of ROLE_ORDER[role] ?? [role as MailFolderRole]) {
    const found = folders.find((f) => f.role === wanted);
    if (found) return found;
  }
  throw new AppError(409, "MAIL_FOLDER_ROLE_MISSING", "The account has no folder for this", { role });
}

export async function findFolderByPath(client: MailClient, path: string): Promise<RoleFolder> {
  const found = (await roleFolders(client)).find((f) => f.path === path);
  if (!found) throw mailNotFound("folder");
  return found;
}

// ---- checks ----

/** Under another UIDVALIDITY the same uid can be another message: nothing is read or changed. */
export function assertUidValidity(box: { uidValidity: bigint }, expected: string): void {
  if (String(box.uidValidity) !== expected) throw uidValidityChanged();
}

const hasCapability = (client: MailClient, name: string) => client.capabilities.has(name);

// Without MOVE imapflow falls back to COPY + \Deleted + EXPUNGE, and without UIDPLUS that EXPUNGE is the global
// one, which takes along every other message already marked deleted in the folder.
export function assertSafeToRemove(client: MailClient, { needsMove }: { needsMove: boolean }): void {
  const ok = needsMove ? hasCapability(client, "MOVE") || hasCapability(client, "UIDPLUS") : hasCapability(client, "UIDPLUS");
  if (!ok) throw unsupportedOperation();
}

/** imapflow returns `false` instead of throwing when the server refuses MOVE, STORE or EXPUNGE. */
export function assertCommandOk(result: unknown): void {
  if (!result) throw mailCommandFailed();
}

// Without MOVE, imapflow copies, then deletes from the source and returns the result of the copy even when the
// delete failed: check the uids really left the source.
export async function assertLeftSource(client: MailClient, uids: number[]): Promise<void> {
  if (hasCapability(client, "MOVE")) return;
  const remaining = await client.search({ uid: uids.join(",") }, { uid: true });
  if (!Array.isArray(remaining) || remaining.length > 0) throw mailCommandFailed();
}
