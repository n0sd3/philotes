/** Fixed-window counter in memory. Create one per app instance (never at module level). */
export function createRateLimiter(max: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return {
    /** Counts an attempt; returns the seconds to wait when the limit is exceeded, otherwise 0. */
    hit(key: string, now = Date.now()): number {
      for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
      const entry = hits.get(key) ?? { count: 0, resetAt: now + windowMs };
      entry.count += 1;
      hits.set(key, entry);
      return entry.count > max ? Math.ceil((entry.resetAt - now) / 1000) : 0;
    },
    reset(key: string): void {
      hits.delete(key);
    },
  };
}
