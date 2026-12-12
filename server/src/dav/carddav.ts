// CardDAV (RFC 6352), read only: the address books of the home, the cards of a book, and the cards themselves by
// addressbook-multiget. No method here writes: contacts are imported, never written back.
import { DavError, type DavContext, davRequest, expectMultistatus } from "./http.js";
import { canonicalPath, canonicalUrl, insideCollection, sameHome, samePath } from "./paths.js";
import { allowedUrl, ICLOUD_LIMITS } from "./providers.js";
import { CARDDAV, CALSERVER, DAV, hasResourceType, normalizeEtag, parseMultistatus, propOf, propText } from "./xml.js";

export type RemoteBook = { url: string; name: string };
export type ListedCard = { href: string; path: string; etag: string | null; size: number | null };

const BOOKS_BODY = `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:cs="${CALSERVER}"><d:prop><d:resourcetype/><d:displayname/><cs:getctag/></d:prop></d:propfind>`;
const LIST_BODY = `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:getetag/><d:getcontentlength/><d:resourcetype/></d:prop></d:propfind>`;

export async function listBooks(ctx: DavContext, homeUrl: string): Promise<{ books: RemoteBook[]; complete: boolean }> {
  const response = await davRequest(ctx, "PROPFIND", homeUrl, { depth: "1", body: BOOKS_BODY });
  if (response.status === 404 || !sameHome(response.url, homeUrl)) throw new DavError("PROTOCOL", 404, "PROPFIND");
  const ms = parseMultistatus(expectMultistatus(response, "PROPFIND"));
  const books = new Map<string, RemoteBook>();
  for (const entry of ms.responses) {
    if (!hasResourceType(entry, CARDDAV, "addressbook") || samePath(entry.href, homeUrl)) continue;
    let url: string;
    try {
      url = canonicalUrl(new URL(entry.href, response.url).toString(), true);
    } catch {
      continue;
    }
    if (!allowedUrl(ctx.provider, url, ctx.davDev)) continue;
    books.set(url, { url, name: propText(entry, DAV, "displayname") || canonicalPath(url) });
  }
  const list = [...books.values()];
  return { books: list.slice(0, ICLOUD_LIMITS.booksMax), complete: !ms.incomplete && list.length <= ICLOUD_LIMITS.booksMax };
}

/** The direct children of a book. `complete` is false when the server cut the listing (507 or a cut body). */
export async function listCards(ctx: DavContext, bookUrl: string): Promise<{ cards: ListedCard[]; complete: boolean }> {
  const response = await davRequest(ctx, "PROPFIND", bookUrl, { depth: "1", body: LIST_BODY, timeoutMs: ICLOUD_LIMITS.reportMs });
  if (response.status === 507) return { cards: [], complete: false };
  const ms = parseMultistatus(expectMultistatus(response, "PROPFIND"));
  const cards: ListedCard[] = [];
  for (const entry of ms.responses) {
    if (samePath(entry.href, bookUrl)) {
      // The book itself answering with an error is not a listing.
      if (entry.status !== null && entry.status >= 400 && entry.status !== 507) throw new DavError("PROTOCOL", entry.status, "PROPFIND");
      continue;
    }
    if (hasResourceType(entry, DAV, "collection") || !insideCollection(bookUrl, entry.href)) continue;
    if (entry.status !== null && entry.status >= 400) continue;
    const length = propText(entry, DAV, "getcontentlength");
    cards.push({
      href: entry.href,
      path: canonicalPath(entry.href),
      etag: normalizeEtag(propText(entry, DAV, "getetag")),
      size: length && /^\d+$/.test(length) ? Number(length) : null,
    });
  }
  return { cards, complete: !ms.incomplete };
}

export type FetchedCard = { path: string; etag: string | null; data: string };

/**
 * Batches by a byte budget (sizes from the listing): a whole book in one answer would pass the transport cap, fail
 * forever, and the good cards would never arrive. An item larger than the budget closes the batch and stays alone.
 */
export function planBatches<T extends { size: number | null }>(items: T[]): T[][] {
  const batches: T[][] = [];
  let current: T[] = [];
  let bytes = 0;
  for (const item of items) {
    const size = item.size ?? ICLOUD_LIMITS.multigetUnknownBytes;
    if (current.length && (current.length >= ICLOUD_LIMITS.multigetBatchItems || bytes + size > ICLOUD_LIMITS.multigetBatchBytes)) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(item);
    bytes += size;
  }
  if (current.length) batches.push(current);
  return batches;
}

/** A batch over the cap is halved until it fits; a single card that still does not fit is skipped. */
export async function fetchBisecting<T, R>(items: T[], fetchBatch: (batch: T[]) => Promise<R[]>): Promise<{ done: R[]; failed: T[] }> {
  if (!items.length) return { done: [], failed: [] };
  try {
    return { done: await fetchBatch(items), failed: [] };
  } catch (error) {
    if (!(error instanceof DavError && error.code === "TOO_LARGE")) throw error;
    if (items.length === 1) return { done: [], failed: items };
    const middle = Math.ceil(items.length / 2);
    const first = await fetchBisecting(items.slice(0, middle), fetchBatch);
    const second = await fetchBisecting(items.slice(middle), fetchBatch);
    return { done: [...first.done, ...second.done], failed: [...first.failed, ...second.failed] };
  }
}

const escapeXml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function multiget(ctx: DavContext, bookUrl: string, cards: ListedCard[]): Promise<FetchedCard[]> {
  const wanted = new Set(cards.map((c) => c.path));
  const body =
    `<?xml version="1.0" encoding="utf-8"?><card:addressbook-multiget xmlns:d="DAV:" xmlns:card="${CARDDAV}"><d:prop><d:getetag/><card:address-data/></d:prop>` +
    cards.map((c) => `<d:href>${escapeXml(c.path)}</d:href>`).join("") +
    "</card:addressbook-multiget>";
  const response = await davRequest(ctx, "REPORT", bookUrl, { depth: "1", body, timeoutMs: ICLOUD_LIMITS.reportMs });
  const ms = parseMultistatus(expectMultistatus(response, "REPORT"));
  if (ms.incomplete) throw new DavError("TOO_LARGE", 507, "REPORT");
  const out: FetchedCard[] = [];
  for (const entry of ms.responses) {
    const path = canonicalPath(entry.href);
    const data = propOf(entry, CARDDAV, "address-data")?.text;
    if (!wanted.has(path) || !insideCollection(bookUrl, entry.href) || data === undefined || (entry.status !== null && entry.status >= 400)) continue;
    wanted.delete(path);
    out.push({ path, etag: normalizeEtag(propText(entry, DAV, "getetag")), data });
  }
  return out;
}

/** The cards, fetched in batches; `failed` are cards that do not fit even alone. Cards the server did not return are left out. */
export async function multigetCards(ctx: DavContext, bookUrl: string, cards: ListedCard[]): Promise<{ cards: FetchedCard[]; failed: ListedCard[] }> {
  const out: FetchedCard[] = [];
  const failed: ListedCard[] = [];
  for (const batch of planBatches(cards)) {
    const result = await fetchBisecting(batch, (items) => multiget(ctx, bookUrl, items));
    out.push(...result.done);
    failed.push(...result.failed);
  }
  return { cards: out, failed };
}
