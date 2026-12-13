// Requests per client IP, in fixed windows. Pure and in memory, so it is
// unit-tested. In memory means per server instance: on Vercel each instance
// counts on its own, so this caps a single client's burst, not a distributed
// flood (Vercel's firewall rate-limit rules cover that, outside this code).

export type Limit = { max: number; windowMs: number };

export type Verdict = { ok: true } | { ok: false; retryAfterS: number };

export class RateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(
    private readonly limit: Limit,
    private readonly now: () => number = Date.now,
    /** Clients tracked at once; past it, expired windows are dropped first. */
    private readonly maxKeys = 10_000,
  ) {}

  hit(key: string): Verdict {
    const now = this.now();
    let w = this.windows.get(key);
    if (!w || now - w.start >= this.limit.windowMs) {
      if (!w && this.windows.size >= this.maxKeys) this.prune(now);
      w = { start: now, count: 0 };
      this.windows.set(key, w);
    }
    w.count += 1;
    if (w.count <= this.limit.max) return { ok: true };
    return { ok: false, retryAfterS: Math.max(1, Math.ceil((w.start + this.limit.windowMs - now) / 1000)) };
  }

  private prune(now: number) {
    for (const [key, w] of this.windows) {
      if (now - w.start >= this.limit.windowMs) this.windows.delete(key);
    }
    // Still full: forget everyone rather than grow without bound.
    if (this.windows.size >= this.maxKeys) this.windows.clear();
  }
}

/**
 * The client's IP. On Vercel, `x-real-ip` and `x-forwarded-for` are set by
 * its edge, and a client cannot forge them. Served locally (`just frontend`,
 * on 127.0.0.1 only) every request is the user's own.
 */
export function clientIp(headers: { get(name: string): string | null }): string {
  const real = headers.get("x-real-ip")?.trim();
  if (real) return real;
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "local";
}
