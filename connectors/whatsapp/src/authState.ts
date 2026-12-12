// The library's authentication state on Philotes storage: credentials in the connection's sealed secret, Signal
// keys in wa_keys. A read error is an error, never "missing": answering "no key" on a failed read makes the
// library create new sessions and the contact sees "waiting for this message".
import type { ChannelHost } from "@philotes/server/channels";
import { sql } from "drizzle-orm";
import type { AuthenticationCreds, SignalDataSet, SignalDataTypeMap, SignalKeyStore } from "libzapitu-rf";
import wa from "./wa.js";

type Db = ChannelHost["db"];

export const toJson = (value: unknown): string => JSON.stringify(value, wa.BufferJSON.replacer);
export const fromJson = <T>(text: string): T => JSON.parse(text, wa.BufferJSON.reviver) as T;

export type KeyStore = SignalKeyStore & { clear(): Promise<void> };

export function createKeyStore(db: Db, connectionId: string): KeyStore {
  return {
    async get<T extends keyof SignalDataTypeMap>(type: T, ids: string[]) {
      const found: { [id: string]: SignalDataTypeMap[T] } = {};
      if (ids.length === 0) return found;
      const { rows } = await db.execute<{ key: string; value: string }>(
        sql`select key, value::text as value from wa_keys where connection_id = ${connectionId} and type = ${type} and key in ${ids}`,
      );
      for (const row of rows) {
        const value = fromJson<SignalDataTypeMap[T]>(row.value);
        found[row.key] = (type === "app-state-sync-key" ? wa.proto.Message.AppStateSyncKeyData.fromObject(value as object) : value) as SignalDataTypeMap[T];
      }
      return found;
    },
    async set(data: SignalDataSet) {
      // One transaction per batch: the library commits a batch of key changes as a unit and retries it whole.
      await db.transaction(async (tx) => {
        for (const [type, entries] of Object.entries(data)) {
          for (const [key, value] of Object.entries(entries ?? {})) {
            if (value) {
              await tx.execute(
                sql`insert into wa_keys (connection_id, type, key, value) values (${connectionId}, ${type}, ${key}, ${toJson(value)}::jsonb)
                    on conflict (connection_id, type, key) do update set value = excluded.value`,
              );
            } else {
              await tx.execute(sql`delete from wa_keys where connection_id = ${connectionId} and type = ${type} and key = ${key}`);
            }
          }
        }
      });
    },
    async clear() {
      await db.execute(sql`delete from wa_keys where connection_id = ${connectionId}`);
    },
  };
}

export async function loadCreds(loadSecret: () => Promise<string | null>): Promise<AuthenticationCreds> {
  const secret = await loadSecret();
  return secret ? fromJson<AuthenticationCreds>(secret) : wa.initAuthCreds();
}

type Log = { error(obj: object, msg: string): void };

/**
 * Serialized credential writes: each write stores a snapshot taken when it was queued, so the last write is the
 * latest state whatever the timing of the database. A failed write is retried (3 attempts, 2 s apart); a write
 * that still fails is logged and rejected for its caller, and the queue goes on.
 */
export class CredsWriter {
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly save: (value: string | null) => Promise<void>,
    private readonly log: Log,
    private readonly attempts = 3,
    private readonly delayMs = 2000,
  ) {}

  write(creds: AuthenticationCreds): Promise<void> {
    return this.enqueue(toJson(creds));
  }

  /** Forgets the credentials, after every write queued before it. */
  clear(): Promise<void> {
    return this.enqueue(null);
  }

  /** Resolves when every queued write has finished. */
  idle(): Promise<void> {
    return this.chain;
  }

  private enqueue(value: string | null): Promise<void> {
    const run = this.chain.then(async () => {
      for (let attempt = 1; ; attempt++) {
        try {
          await this.save(value);
          return;
        } catch (error) {
          if (attempt >= this.attempts) {
            this.log.error({ err: { message: (error as Error).message } }, "credentials not saved");
            throw error;
          }
          await new Promise((resolve) => setTimeout(resolve, this.delayMs));
        }
      }
    });
    this.chain = run.catch(() => undefined);
    return run;
  }
}
