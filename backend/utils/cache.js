/**
 * Bounded in-memory TTL cache (LRU eviction via Map insertion order).
 * Per-process only: each instance warms its own copy, which is acceptable for a single
 * web instance. Keys include the dataset version, so a reimport naturally invalidates entries.
 */
class TtlCache {
  constructor({ ttlMs, maxEntries }) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.map = new Map();
    this.hits = 0;
    this.misses = 0;
  }

  get enabled() {
    return this.ttlMs > 0 && this.maxEntries > 0;
  }

  get(key) {
    if (!this.enabled) return undefined;
    const entry = this.map.get(key);
    if (!entry || entry.expiresAt <= Date.now()) {
      if (entry) this.map.delete(key);
      this.misses += 1;
      return undefined;
    }
    // Re-insert to mark as most recently used.
    this.map.delete(key);
    this.map.set(key, entry);
    this.hits += 1;
    return entry.value;
  }

  set(key, value) {
    if (!this.enabled) return;
    this.map.delete(key);
    this.map.set(key, { value, expiresAt: Date.now() + this.ttlMs });
    while (this.map.size > this.maxEntries) {
      this.map.delete(this.map.keys().next().value); // evict least recently used
    }
  }

  /** Return the cached value or compute it once; concurrent callers share one in-flight promise. */
  async wrap(key, compute) {
    const cached = this.get(key);
    if (cached !== undefined) return { value: await cached, hit: true };
    const promise = compute();
    this.set(key, promise);
    try {
      return { value: await promise, hit: false };
    } catch (err) {
      this.map.delete(key); // never cache failures
      throw err;
    }
  }

  clear() {
    this.map.clear();
  }

  stats() {
    return { entries: this.map.size, maxEntries: this.maxEntries, ttlSeconds: this.ttlMs / 1000, hits: this.hits, misses: this.misses };
  }
}

module.exports = { TtlCache };
