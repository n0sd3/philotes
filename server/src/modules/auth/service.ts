import type { Account, ChangePasswordInput, ListResult, LoginInput, Session, SetupInput } from "@philotes/shared";
import { and, count, desc, eq, lt, ne } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { account, sessions } from "../../db/schema.js";
import { hashSessionToken, newSessionToken, SESSION_TTL_MS } from "../../lib/auth.js";
import { AppError, isUniqueViolation, notFound } from "../../lib/errors.js";
import { createRateLimiter } from "../../lib/rate-limit.js";
import { dummyHash, hashPassword, needsRehash, verifyPassword } from "./password.js";

type AccountRow = typeof account.$inferSelect;

export function toAccount(row: AccountRow): Account {
  return {
    id: row.id,
    displayName: row.displayName,
    email: row.email,
    locale: row.locale as Account["locale"],
    timezone: row.timezone,
    theme: row.theme as Account["theme"],
    createdAt: row.createdAt.toISOString(),
  };
}

export async function needsSetup(db: Db): Promise<boolean> {
  const [row] = await db.select({ n: count() }).from(account);
  return row?.n === 0;
}

/** Creates the one and only account; 409 `ALREADY_SET_UP` once it exists (also under concurrent calls). */
export async function createOwner(db: Db, input: SetupInput): Promise<Account> {
  const alreadySetUp = new AppError(409, "ALREADY_SET_UP", "The account already exists");
  if (!(await needsSetup(db))) throw alreadySetUp;
  const passwordHash = await hashPassword(input.password);
  try {
    const [row] = await db
      .insert(account)
      .values({ displayName: input.displayName, email: input.email, passwordHash, timezone: input.timezone, locale: input.locale })
      .returning();
    return toAccount(row!);
  } catch (error) {
    if (isUniqueViolation(error, "account_singleton_unique")) throw alreadySetUp;
    throw error;
  }
}

export async function getAccount(db: Db): Promise<Account> {
  const [row] = await db.select().from(account);
  if (!row) throw new AppError(401, "UNAUTHENTICATED", "Sign in required");
  return toAccount(row);
}

/** Returns the account when the credentials match, otherwise 401 `INVALID_CREDENTIALS`. */
export async function checkCredentials(db: Db, input: LoginInput): Promise<Account> {
  const [row] = await db.select().from(account).where(eq(account.email, input.email));
  const valid = await verifyPassword(input.password, row?.passwordHash ?? (await dummyHash()));
  if (!row || !valid) throw new AppError(401, "INVALID_CREDENTIALS", "Wrong e-mail or password");
  if (needsRehash(row.passwordHash)) {
    // Weaker parameters than today's: upgrade now that we hold the plain password. The guard keeps a concurrent password change.
    const passwordHash = await hashPassword(input.password);
    await db.update(account).set({ passwordHash }).where(and(eq(account.id, row.id), eq(account.passwordHash, row.passwordHash)));
  }
  return toAccount(row);
}

/** Opens a session and returns its token (for the cookie). Also drops expired sessions. */
export async function openSession(db: Db, userAgent: string | undefined): Promise<string> {
  const now = new Date();
  await db.delete(sessions).where(lt(sessions.expiresAt, now));
  const token = newSessionToken();
  await db.insert(sessions).values({
    tokenHash: hashSessionToken(token),
    expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
    userAgent: userAgent?.slice(0, 500) ?? null,
  });
  return token;
}

export async function closeSession(db: Db, sessionId: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, sessionId));
}

export async function listSessions(db: Db, currentId: string): Promise<ListResult<Session>> {
  const rows = await db.select().from(sessions).orderBy(desc(sessions.lastSeenAt));
  const items = rows.map((s) => ({
    id: s.id,
    createdAt: s.createdAt.toISOString(),
    lastSeenAt: s.lastSeenAt.toISOString(),
    expiresAt: s.expiresAt.toISOString(),
    userAgent: s.userAgent,
    current: s.id === currentId,
  }));
  return { items, total: items.length };
}

export async function revokeSession(db: Db, sessionId: string): Promise<void> {
  const deleted = await db.delete(sessions).where(eq(sessions.id, sessionId)).returning({ id: sessions.id });
  if (deleted.length === 0) throw notFound("Session");
}

// A stolen session must not be able to guess the password through a route that asks to confirm it:
// 5 wrong confirmations per 15 minutes, per app instance (the same budget as the sign-in form).
const confirmLimiters = new WeakMap<Db, ReturnType<typeof createRateLimiter>>();

/** The owner's account row when `password` is its password; 400 `WRONG_PASSWORD` otherwise, 429 `RATE_LIMITED` after too many. */
export async function requireOwnerPassword(db: Db, password: string) {
  let limiter = confirmLimiters.get(db);
  if (!limiter) confirmLimiters.set(db, (limiter = createRateLimiter(5, 15 * 60 * 1000)));
  if (limiter.hit("owner") > 0) throw new AppError(429, "RATE_LIMITED", "Too many wrong passwords; try again later");
  const [row] = await db.select().from(account);
  if (!row || !(await verifyPassword(password, row.passwordHash))) {
    throw new AppError(400, "WRONG_PASSWORD", "The current password is wrong");
  }
  limiter.reset("owner");
  return row;
}

/** Changes the password and signs out every other session. 400 `WRONG_PASSWORD` if the current one is wrong. */
export async function changePassword(db: Db, currentSessionId: string, input: ChangePasswordInput): Promise<void> {
  const row = await requireOwnerPassword(db, input.currentPassword);
  const passwordHash = await hashPassword(input.newPassword);
  await db.transaction(async (tx) => {
    await tx.update(account).set({ passwordHash }).where(eq(account.id, row.id));
    await tx.delete(sessions).where(ne(sessions.id, currentSessionId));
  });
}
