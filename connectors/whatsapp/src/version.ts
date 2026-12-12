// The WhatsApp Web version the socket announces. Only the library's official lookup (WhatsApp Web itself) is
// asked; when it fails, the version bundled with the library is used. A looked-up version is cached for a day,
// the fallback for five minutes so a network hiccup at boot does not pin the old version all day.
import wa from "./wa.js";

export type WaVersion = [number, number, number];

type Lookup = () => Promise<{ version: WaVersion; error?: unknown }>;

const DAY_MS = 24 * 60 * 60 * 1000;
const FALLBACK_TTL_MS = 5 * 60 * 1000;

export function createVersionSource(lookup: Lookup = () => wa.fetchLatestWaWebVersion({ timeout: 10_000 }), now: () => number = Date.now) {
  const fallback = [...wa.DEFAULT_CONNECTION_CONFIG.version] as WaVersion;
  let cached: { version: WaVersion; expires: number } | undefined;
  return async (): Promise<WaVersion> => {
    if (cached && cached.expires > now()) return cached.version;
    let found: WaVersion | undefined;
    try {
      const result = await lookup();
      if (!result.error && result.version.length === 3 && result.version.every((n) => Number.isInteger(n) && n > 0)) found = result.version;
    } catch {
      // the fallback below
    }
    cached = found ? { version: found, expires: now() + DAY_MS } : { version: fallback, expires: now() + FALLBACK_TTL_MS };
    return cached.version;
  };
}
