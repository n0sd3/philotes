import { SEARCH_MIN_LENGTH, type SearchGroup, type SearchJournalEntry, type SearchParams, type SearchPerson, type SearchResults } from "@philotes/shared";
import { and, asc, desc, isNull, or, sql } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { groups, journalEntries, people } from "../../db/schema.js";
import { escapeLike, normalizeForSearch } from "../../lib/text.js";
import { personMatchesTerm } from "../people/service.js";

// Typo tolerance for people uses pg_trgm word_similarity (share of the query's trigrams found in the
// best-matching run of words of the name). 0.2 is the lowest value that still lets a letter swap such as
// "jaoo" find "joao" (they share one of five trigrams: the word start); anything lower matches every name
// that merely begins with the same letter. Since 0.2 is permissive for short words, fuzzy matching only runs
// from FUZZY_MIN_LENGTH characters (a 2-3 letter query is a prefix, not a misspelling), and every
// substring match is ranked before every fuzzy one.
const FUZZY_THRESHOLD = 0.2;
const FUZZY_MIN_LENGTH = 4;

async function searchPeople(db: Db, q: string, limit: number): Promise<SearchPerson[]> {
  const substring = personMatchesTerm(q);
  const fuzzy = q.length >= FUZZY_MIN_LENGTH;
  const similarity = sql`word_similarity(${q}::text, ${people.searchText})`;
  // One transaction so the threshold (a session setting read by the `<%` operator, which can use the GIN index) stays local.
  return db.transaction(async (tx) => {
    if (fuzzy) await tx.execute(sql`select set_config('pg_trgm.word_similarity_threshold', ${String(FUZZY_THRESHOLD)}, true)`);
    return tx
      .select({ id: people.id, displayName: people.displayName })
      .from(people)
      .where(and(isNull(people.deletedAt), fuzzy ? or(substring, sql`${q}::text <% ${people.searchText}`) : substring))
      .orderBy(sql`case when ${substring} then 0 else 1 end`, desc(similarity), asc(people.displayName))
      .limit(limit);
  });
}

function searchGroups(db: Db, q: string, limit: number): Promise<SearchGroup[]> {
  const name = sql`unaccent(lower(${groups.name}))`;
  return db
    .select({ id: groups.id, name: groups.name, color: groups.color })
    .from(groups)
    .where(sql`${name} like ${`%${escapeLike(q)}%`}`)
    .orderBy(sql`case when ${name} like ${`${escapeLike(q)}%`} then 0 else 1 end`, asc(groups.name))
    .limit(limit);
}

function searchJournal(db: Db, q: string, limit: number): Promise<SearchJournalEntry[]> {
  const contains = `%${escapeLike(q)}%`;
  const title = sql`unaccent(lower(coalesce(${journalEntries.title}, '')))`;
  const body = sql`unaccent(lower(coalesce(${journalEntries.body}, '')))`;
  return db
    .select({
      id: journalEntries.id,
      happenedOn: journalEntries.happenedOn,
      kind: journalEntries.kind,
      title: journalEntries.title,
      snippet: sql<string | null>`left(${journalEntries.body}, 200)`,
    })
    .from(journalEntries)
    .where(and(isNull(journalEntries.deletedAt), sql`(${title} like ${contains} or ${body} like ${contains})`))
    .orderBy(sql`case when ${title} like ${contains} then 0 else 1 end`, desc(journalEntries.happenedOn), desc(journalEntries.createdAt))
    .limit(limit) as Promise<SearchJournalEntry[]>;
}

/** Global search: a short ranked list per category. Accent- and case-insensitive; the trash is never searched. */
export async function search(db: Db, params: SearchParams): Promise<SearchResults> {
  const q = normalizeForSearch(params.q);
  if (q.length < SEARCH_MIN_LENGTH) return { people: [], groups: [], journal: [] };
  const [peopleHits, groupHits, journalHits] = await Promise.all([
    searchPeople(db, q, params.limit),
    searchGroups(db, q, params.limit),
    searchJournal(db, q, params.limit),
  ]);
  return { people: peopleHits, groups: groupHits, journal: journalHits };
}
