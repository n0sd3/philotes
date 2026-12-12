// Alternate ids (LIDs, "<n>@lid") and phone ids ("<digits>@s.whatsapp.net") of the same contact. The server
// sends messages, receipts and group participants by LID, with the phone only sometimes alongside. Pairs are
// learned only from what the server says (message envelopes, phone-number-share and contact events), never guessed.
import type { ChannelHost } from "@philotes/server/channels";
import { sql } from "drizzle-orm";
import wa from "./wa.js";

type Db = ChannelHost["db"];

export const isLid = (jid: string | null | undefined): jid is string => !!jid && jid.endsWith("@lid");
export const isPhoneJid = (jid: string | null | undefined): jid is string => !!jid && jid.endsWith("@s.whatsapp.net");
/** Drops the device suffix: "5511990000001:12@s.whatsapp.net" → "5511990000001@s.whatsapp.net". */
export const normalizeJid = (jid: string): string => wa.jidNormalizedUser(jid) || jid;

export class LidMap {
  private readonly toPhone = new Map<string, string>();
  private readonly toLid = new Map<string, string>();

  constructor(
    private readonly db: Db,
    private readonly connectionId: string,
  ) {}

  async load(): Promise<void> {
    const { rows } = await this.db.execute<{ lid: string; phone_jid: string }>(
      sql`select lid, phone_jid from wa_lid_map where connection_id = ${this.connectionId}`,
    );
    for (const row of rows) this.remember(row.lid, row.phone_jid);
  }

  phoneOf(lid: string): string | undefined {
    return this.toPhone.get(normalizeJid(lid));
  }

  lidOf(phoneJid: string): string | undefined {
    return this.toLid.get(normalizeJid(phoneJid));
  }

  /** Stores a pair the server revealed; returns true when it was new. Pairs of the wrong shape are ignored. */
  async record(lid: string | null | undefined, phoneJid: string | null | undefined): Promise<boolean> {
    if (!isLid(lid) || !isPhoneJid(phoneJid)) return false;
    const l = normalizeJid(lid);
    const p = normalizeJid(phoneJid);
    if (this.toPhone.get(l) === p) return false;
    await this.db.execute(
      sql`insert into wa_lid_map (connection_id, lid, phone_jid) values (${this.connectionId}, ${l}, ${p})
          on conflict (connection_id, lid) do update set phone_jid = excluded.phone_jid`,
    );
    this.remember(l, p);
    return true;
  }

  private remember(lid: string, phoneJid: string): void {
    this.toPhone.set(lid, phoneJid);
    this.toLid.set(phoneJid, lid);
  }
}
