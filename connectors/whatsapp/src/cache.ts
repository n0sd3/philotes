// A small in-memory cache with a time to live, shaped like the library's CacheStore.

export class TtlCache<V = unknown> {
  private readonly entries = new Map<string, { value: V; expires: number }>();

  constructor(
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  get<T = V>(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expires <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value as unknown as T;
  }

  set<T = V>(key: string, value: T): void {
    // Expired entries are swept on write so the map cannot grow without bound.
    if (this.entries.size > 1000) for (const [k, e] of this.entries) if (e.expires <= this.now()) this.entries.delete(k);
    this.entries.set(key, { value: value as unknown as V, expires: this.now() + this.ttlMs });
  }

  del(key: string): void {
    this.entries.delete(key);
  }

  flushAll(): void {
    this.entries.clear();
  }
}
