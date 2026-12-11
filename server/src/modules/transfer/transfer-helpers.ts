import { sql } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { expect } from "vitest";
import type { Inject } from "../../test/helpers.js";

export type Owner = { inject: Inject };

export const card = (...lines: string[]) => ["BEGIN:VCARD", "VERSION:3.0", ...lines, "END:VCARD"].join("\r\n");

export async function send(owner: Owner, method: "GET" | "POST" | "DELETE", url: string, payload?: unknown) {
  return owner.inject({ method, url: `/api/v1${url}`, ...(payload === undefined ? {} : { payload: payload as object }) });
}

export async function create(owner: Owner, url: string, payload: unknown) {
  const res = await send(owner, "POST", url, payload);
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}

export const importFile = (owner: Owner, format: "vcard" | "json", content: string, skipDuplicates = false) =>
  send(owner, "POST", "/transfer/import", { format, content, skipDuplicates });
export const previewFile = (owner: Owner, format: "vcard" | "json", content: string) =>
  send(owner, "POST", "/transfer/import/preview", { format, content });

export async function names(owner: Owner): Promise<string[]> {
  const list = (await send(owner, "GET", "/people?limit=200")).json();
  return list.items.map((p: { displayName: string }) => p.displayName);
}

/** Empties the instance's content (the account stays), like a fresh install that is about to restore a backup. */
export async function wipe(db: Db) {
  await db.execute(sql`delete from people`);
  await db.execute(sql`delete from groups`);
  await db.execute(sql`delete from reminders`);
  await db.execute(sql`delete from journal_entries`);
  await db.execute(sql`delete from relationship_types where key is null`);
}
