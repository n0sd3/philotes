// Duplicate suggestions: pairs of people (not in the trash) that probably are the same person.
import type { DuplicatePair, DuplicateReason, DuplicatesParams, ListResult } from "@philotes/shared";
import { duplicateReasons } from "@philotes/shared";
import { sql } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { getPersonSummaries } from "../people/service.js";

/**
 * pg_trgm similarity of the unaccented lower-case display names from which two people count as alike.
 * Measured on typical names: a one-letter slip ("Jonathan"/"Jonathon Smith" 0.67) scores above it, different
 * surnames ("Ana Silva"/"Ana Souza" 0.33) well below. Lower values start pairing mere namesakes.
 */
export const NAME_SIMILARITY_THRESHOLD = 0.6;

/** Phones are compared by digits; shorter than this they are too ambiguous (extensions, short codes) to pair people. */
const MIN_PHONE_DIGITS = 8;

type PairRow = { a_id: string | null; b_id: string | null; rank: number | null; total: string };

// shortcut: the name comparison is a self-join (quadratic in the number of people); fine for one
// person's address book (a few thousand), needs a blocking key or a trigram index on display_name beyond that.
function pairsQuery(params: DuplicatesParams) {
  const digits = sql`regexp_replace(value, '\\D', '', 'g')`;
  const norm = (column: string) => sql.raw(`lower(unaccent(${column}))`);
  return sql`
    with active as (select id, display_name from people where deleted_at is null),
    emails as (
      select person_id, lower(trim(value)) as v from person_contact_points where kind = 'email'
    ),
    phones as (
      select person_id, ${digits} as v from person_contact_points where kind = 'phone'
    ),
    found as (
      select a.person_id as a_id, b.person_id as b_id, 1 as rank
      from emails a join emails b on a.person_id < b.person_id and a.v = b.v and a.v <> ''
      union all
      -- A missing country code is tolerated: the shorter number must be the tail of the longer one.
      select a.person_id, b.person_id, 2
      from phones a join phones b
        on a.person_id < b.person_id
       and length(a.v) >= ${MIN_PHONE_DIGITS} and length(b.v) >= ${MIN_PHONE_DIGITS}
       and right(a.v, ${MIN_PHONE_DIGITS}) = right(b.v, ${MIN_PHONE_DIGITS})
       and right(a.v, least(length(a.v), length(b.v))) = right(b.v, least(length(a.v), length(b.v)))
      union all
      select a.id, b.id, 3
      from active a join active b
        on a.id < b.id
       and similarity(${norm("a.display_name")}, ${norm("b.display_name")}) >= ${NAME_SIMILARITY_THRESHOLD}::real
    ),
    pairs as (
      select distinct on (f.a_id, f.b_id) f.a_id, f.b_id, f.rank
      from found f
      join active pa on pa.id = f.a_id
      join active pb on pb.id = f.b_id
      order by f.a_id, f.b_id, f.rank
    )
    select p.a_id, p.b_id, p.rank, c.total
    from (select count(*) as total from pairs) c
    left join lateral (
      select * from pairs order by rank, a_id, b_id limit ${params.limit} offset ${params.offset}
    ) p on true
    order by p.rank, p.a_id, p.b_id`;
}

export async function listDuplicates(db: Db, params: DuplicatesParams): Promise<ListResult<DuplicatePair>> {
  const { rows } = await db.execute<PairRow>(pairsQuery(params));
  const total = Number(rows[0]?.total ?? 0);
  const found = rows.filter((row): row is PairRow & { a_id: string; b_id: string; rank: number } => row.a_id !== null);
  const summaries = new Map(
    (await getPersonSummaries(db, [...new Set(found.flatMap((row) => [row.a_id, row.b_id]))])).map((p) => [p.id, p]),
  );
  const items = found.map((row) => ({
    a: summaries.get(row.a_id)!,
    b: summaries.get(row.b_id)!,
    reason: duplicateReasons[row.rank - 1] as DuplicateReason,
  }));
  return { items, total };
}
