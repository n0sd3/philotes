// What the bridge code keeps while the server runs: the link (read from the `settings` row on every call, so a
// change is seen at once) and the heartbeat's memory. Nothing of Reminders or Notes is kept.
import type { AppleService } from "@philotes/shared";
import { eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { Db } from "../db/client.js";
import { settings } from "../db/schema.js";
import type { SecretBox } from "../lib/secretBox.js";
import { type BridgeContext, BridgeError, type BridgeRequest, bridgeCall, linkAllowed } from "./client.js";
import { linkUnreadable, type NotFoundKind, notLinked, toAppError } from "./errors.js";
import { isObject } from "./shapes.js";

/** The `settings` key of the link. Any future reader that lists, exports or backs up settings leaves it out. */
export const LINK_KEY = "apple_bridge";

export type StoredLink = { url: string; secret: string; updatedAt: Date };

export type BridgeRuntimeOptions = {
  db: Db;
  secrets: SecretBox;
  log: FastifyBaseLogger;
  fetch?: typeof fetch;
  now?: () => number;
};

export class BridgeRuntime {
  readonly db: Db;
  readonly secrets: SecretBox;
  readonly log: FastifyBaseLogger;
  readonly fetch: typeof fetch;
  readonly now: () => number;
  /** When the heartbeat last forwarded a sync ask, per service. */
  readonly lastSyncAt = new Map<AppleService, number>();

  constructor(options: BridgeRuntimeOptions) {
    this.db = options.db;
    this.secrets = options.secrets;
    this.log = options.log;
    this.fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => Date.now());
  }

  /** The stored row, or null. A row that is not the expected shape is treated as unreadable by `open`. */
  async readLink(): Promise<StoredLink | null> {
    const [row] = await this.db.select().from(settings).where(eq(settings.key, LINK_KEY));
    if (!row) return null;
    const value = isObject(row.value) ? row.value : {};
    return { url: typeof value.url === "string" ? value.url : "", secret: typeof value.secret === "string" ? value.secret : "", updatedAt: row.updatedAt };
  }

  /** URL and token in one statement: a read never pairs an old URL with a new token. */
  async saveLink(url: string, token: string): Promise<StoredLink> {
    const value = { url, secret: this.secrets.seal(token) };
    const [row] = await this.db
      .insert(settings)
      .values({ key: LINK_KEY, value })
      .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } })
      .returning();
    this.lastSyncAt.clear();
    return { url, secret: value.secret, updatedAt: row!.updatedAt };
  }

  async removeLink(): Promise<void> {
    await this.db.delete(settings).where(eq(settings.key, LINK_KEY));
    this.lastSyncAt.clear();
  }

  /** The link ready for a request: the token opened and the URL passing the rule again. */
  context(link: StoredLink): BridgeContext {
    let token: string;
    try {
      token = this.secrets.open(link.secret);
    } catch {
      throw linkUnreadable();
    }
    // A stored URL that fails the rule (written by hand, or before a stricter rule) sends nothing.
    if (!linkAllowed(link.url)) throw linkUnreadable();
    return { origin: link.url, token, fetch: this.fetch, log: this.log };
  }

  async open(): Promise<BridgeContext> {
    const link = await this.readLink();
    if (!link) throw notLinked();
    return this.context(link);
  }

  /** One request; a failure stays a BridgeError, for the callers that decide by its code. */
  async send(request: BridgeRequest, ctx?: BridgeContext): Promise<unknown> {
    return bridgeCall(ctx ?? (await this.open()), request);
  }

  /** One request; a failure becomes its API error. */
  async ask(request: BridgeRequest, what?: NotFoundKind, ctx?: BridgeContext): Promise<unknown> {
    try {
      return await this.send(request, ctx);
    } catch (error) {
      if (error instanceof BridgeError) throw toAppError(error, what);
      throw error;
    }
  }

  closeAll(): void {
    this.lastSyncAt.clear();
  }
}
