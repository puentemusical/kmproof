import { describe, expect, it } from "vitest";

import { clientIp, RateLimiter } from "./ratelimit";

const headers = (h: Record<string, string>) => ({ get: (n: string) => h[n] ?? null });

describe("RateLimiter", () => {
  it("allows max requests per window and key, then says when to retry", () => {
    let now = 0;
    const rl = new RateLimiter({ max: 3, windowMs: 60_000 }, () => now);
    expect([rl.hit("a"), rl.hit("a"), rl.hit("a")].every((v) => v.ok)).toBe(true);
    now = 20_000;
    expect(rl.hit("a")).toEqual({ ok: false, retryAfterS: 40 });
    expect(rl.hit("b").ok).toBe(true);
    now = 60_000;
    expect(rl.hit("a").ok).toBe(true);
  });

  it("stays bounded in memory", () => {
    let now = 0;
    const rl = new RateLimiter({ max: 1, windowMs: 1_000 }, () => now, 3);
    for (const k of ["a", "b", "c"]) rl.hit(k);
    now = 2_000;
    rl.hit("d"); // the expired windows are dropped
    expect(rl.hit("a").ok).toBe(true);
    expect((rl as unknown as { windows: Map<string, unknown> }).windows.size).toBeLessThanOrEqual(3);
  });
});

describe("clientIp", () => {
  it("reads the edge's headers, else counts the request as local", () => {
    expect(clientIp(headers({ "x-real-ip": "203.0.113.7" }))).toBe("203.0.113.7");
    expect(clientIp(headers({ "x-forwarded-for": "203.0.113.8, 10.0.0.1" }))).toBe("203.0.113.8");
    expect(clientIp(headers({}))).toBe("local");
  });
});
