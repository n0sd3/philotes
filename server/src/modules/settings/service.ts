import type { Account, UpdateSettingsInput } from "@philotes/shared";
import type { Db } from "../../db/client.js";
import { account } from "../../db/schema.js";
import { getAccount, toAccount } from "../auth/service.js";

// Profile and preferences live on the account row; the `settings` table is for installation-wide values.
export async function updateSettings(db: Db, input: UpdateSettingsInput): Promise<Account> {
  if (Object.keys(input).length === 0) return getAccount(db);
  const [row] = await db.update(account).set(input).returning();
  if (!row) return getAccount(db); // no account: getAccount answers 401
  return toAccount(row);
}
