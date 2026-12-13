import { describe, expect, it } from "vitest";

import { en } from "@/i18n/en";

import { isLocalSite } from "./site";

describe("isLocalSite", () => {
  it("knows the loopback addresses, and nothing else", () => {
    for (const h of ["localhost", "127.0.0.1", "[::1]", "LOCALHOST"]) expect(isLocalSite(h), h).toBe(true);
    for (const h of ["kmproof.vercel.app", "example.com", "127.0.0.2.example.com"]) expect(isLocalSite(h), h).toBe(false);
  });

  it("suggests the two local addresses only when served locally", () => {
    const { local, hosted } = en.wallet.oneAccountPerSite;
    expect(local).toContain("http://127.0.0.1:3000");
    expect(hosted).not.toMatch(/localhost|127\.0\.0\.1/);
    expect(hosted).toContain("Authorized DApps");
  });
});
