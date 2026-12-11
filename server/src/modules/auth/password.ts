import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

export type PasswordCost = { N: number; r: number; p: number };

/** Current scrypt cost (N = 2^17 needs 128 MiB per hash). */
export const STRONG_COST: PasswordCost = { N: 2 ** 17, r: 8, p: 1 };
const KEY_LENGTH = 64;

let cost = STRONG_COST;
let dummy: Promise<string> | undefined;

/** Test-only: a cheap cost so suites that sign in on every test stay fast. Refuses to run outside Vitest. */
export function useCheapPasswordCostForTests(): void {
  if (!process.env.VITEST) throw new Error("useCheapPasswordCostForTests is only for tests");
  cost = { N: 2 ** 10, r: 8, p: 1 };
  dummy = undefined;
}

export const currentCost = (): PasswordCost => cost;

function derive(password: string, salt: Buffer, { N, r, p }: PasswordCost): Promise<Buffer> {
  // Node refuses N*r*128 bytes of memory unless maxmem is above it; double it for margin.
  const maxmem = 256 * N * r + 1024 * 1024;
  return new Promise((resolve, reject) =>
    scrypt(password, salt, KEY_LENGTH, { N, r, p, maxmem }, (error, key) => (error ? reject(error) : resolve(key))),
  );
}

// Stored as `scrypt$N$r$p$salt$hash`: the parameters travel with the hash, so old hashes keep verifying.
function parse(stored: string) {
  const [algorithm, N, r, p, salt, hash] = stored.split("$");
  const params = { N: Number(N), r: Number(r), p: Number(p) };
  const valid = algorithm === "scrypt" && !!salt && !!hash && Object.values(params).every(Number.isSafeInteger);
  return valid ? { params, salt: Buffer.from(salt, "base64"), hash: Buffer.from(hash, "base64") } : null;
}

export async function hashPassword(password: string, withCost: PasswordCost = cost): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, withCost);
  return ["scrypt", withCost.N, withCost.r, withCost.p, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parse(stored);
  if (!parsed) return false;
  const key = await derive(password, parsed.salt, parsed.params).catch(() => null);
  return !!key && key.length === parsed.hash.length && timingSafeEqual(key, parsed.hash);
}

/** True when the stored hash was made with weaker parameters than the current ones. */
export function needsRehash(stored: string): boolean {
  const parsed = parse(stored);
  return !parsed || parsed.params.N < cost.N || parsed.params.r < cost.r || parsed.params.p < cost.p;
}

/** Compared against when the e-mail is unknown, so the response time does not reveal it. */
export function dummyHash(): Promise<string> {
  return (dummy ??= hashPassword(randomBytes(16).toString("hex")));
}
