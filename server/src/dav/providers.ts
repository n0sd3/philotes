// The DAV providers Philotes knows, as constants, and the rule that decides where the owner's credentials may go.
// Discovery sends the client to other hosts (iCloud's partition hosts), so every URL is checked before any byte is sent.
import { isIP } from "node:net";

export type DavProvider = "icloud" | "dev";
export type DavEndpoints = { caldav: string; carddav: string };

/** iCloud answers the principal on the root of these hosts, so no well-known redirect is needed. */
export const ICLOUD_ENDPOINTS: DavEndpoints = { caldav: "https://caldav.icloud.com/", carddav: "https://contacts.icloud.com/" };

/** The entry points of a provider, or null for `dev` when the installation does not offer it. */
export function endpointsFor(provider: DavProvider, davDev: DavEndpoints | null): DavEndpoints | null {
  return provider === "dev" ? davDev : ICLOUD_ENDPOINTS;
}

/** Credentials go only where this allows: Apple's hosts over https, or the one origin of DAV_DEV_URL. */
export function allowedUrl(provider: DavProvider, url: string | URL, davDev: DavEndpoints | null): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (provider === "dev") return davDev !== null && parsed.origin === new URL(davDev.caldav).origin;
  if (parsed.protocol !== "https:" || parsed.username !== "" || parsed.password !== "" || parsed.port !== "") return false;
  const host = parsed.hostname;
  if (host.endsWith(".") || isIP(host.replace(/^\[|\]$/g, "")) !== 0) return false;
  return host === "icloud.com" || host.endsWith(".icloud.com");
}

/** Times and sizes of the DAV code. The one mutable object: tests lower values, like MAIL_LIMITS. */
export const ICLOUD_LIMITS = {
  requestMs: 30_000,
  reportMs: 60_000,
  probeMs: 20_000,
  redirectsMax: 3,
  responseMaxBytes: 32 * 1024 * 1024,
  eventMaxBytes: 2 * 1024 * 1024,
  calendarsMax: 50,
  parallelCalendars: 4,
  instancesMax: 2000,
  seriesIterationsMax: 50_000,
  seriesInstancesMax: 500,
  calendarsMemoMs: 300_000,
  eventsMemoMs: 60_000,
  eventsMemoEntries: 24,
  booksMax: 25,
  cardsMax: 5000,
  cardMaxBytes: 1024 * 1024,
  multigetBatchItems: 50,
  multigetBatchBytes: 8 * 1024 * 1024,
  multigetUnknownBytes: 64 * 1024,
  previewTtlMs: 900_000,
  xmlMaxDepth: 64,
  xmlMaxNodes: 500_000,
};
