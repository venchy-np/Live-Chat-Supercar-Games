export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly maxEvents: number;
  private readonly windowMs: number;
  private blockedCount = 0;

  constructor(maxEvents: number, windowMs: number) {
    this.maxEvents = maxEvents;
    this.windowMs = windowMs;
  }

  check(key: string, now = Date.now()): boolean {
    const cutoff = now - this.windowMs;
    const list = this.buckets.get(key) ?? [];
    const pruned = list.filter((ts) => ts > cutoff);

    if (pruned.length >= this.maxEvents) {
      this.blockedCount += 1;
      this.buckets.set(key, pruned);
      return false;
    }

    pruned.push(now);
    this.buckets.set(key, pruned);

    // Occasional cleanup to prevent unbounded growth
    if (this.buckets.size > 2000) {
      for (const [bucketKey, timestamps] of this.buckets.entries()) {
        const latest = timestamps[timestamps.length - 1] ?? 0;
        if (latest <= cutoff) {
          this.buckets.delete(bucketKey);
        }
      }
    }
    return true;
  }

  getBlockedCount(): number {
    return this.blockedCount;
  }
}
