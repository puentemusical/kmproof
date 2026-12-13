import { describe, expect, it } from "vitest";

import { allow, allowedHosts, fromThisApp } from "./allowlist";

const SCRIPT = "addr_test1wqh7afwykn744nccat4a83jct4ueas4eesan0qy82ph2rfcwpdp6j";
const HASH = "a".repeat(64);
const q = (s = "") => new URLSearchParams(s);
const seg = (p: string) => p.split("/");

describe("allow", () => {
  it("forwards the reads the builders make", () => {
    for (const path of [
      `addresses/${SCRIPT}/utxos`,
      `addresses/${SCRIPT}/transactions`,
      `txs/${HASH}`,
      `txs/${HASH}/utxos`,
      `addresses/${SCRIPT}/utxos/${"c".repeat(56)}${"73657474696e6773"}`,
      "epochs/latest/parameters",
      "blocks/latest",
    ]) {
      expect(allow("GET", seg(path), q()).ok, path).toBe(true);
    }
  });

  it("refuses what the app never calls", () => {
    for (const path of [
      `scripts/${"b".repeat(56)}/cbor`,
      `assets/${"c".repeat(64)}`,
      `assets/${"c".repeat(64)}/addresses`,
      "genesis",
      "epochs/500/parameters",
      `blocks/${HASH}`,
    ]) {
      expect(allow("GET", seg(path), q()), path).toMatchObject({ ok: false, status: 404 });
    }
    expect(allow("POST", seg("utils/txs/evaluate/utxos"), q(), "application/json")).toMatchObject({
      ok: false,
      status: 404,
    });
  });

  it("keeps pagination and refuses any other query", () => {
    const ok = allow("GET", seg(`addresses/${SCRIPT}/utxos`), q("page=2&count=100&order=desc"));
    expect(ok).toMatchObject({ ok: true, query: "page=2&count=100&order=desc" });
    expect(allow("GET", seg("blocks/latest"), q("x=1"))).toMatchObject({ ok: false, status: 400 });
    expect(allow("GET", seg("blocks/latest"), q("page=../x"))).toMatchObject({ ok: false, status: 400 });
    expect(allow("GET", seg("blocks/latest"), q("count=101"))).toMatchObject({ ok: false, status: 400 });
    expect(allow("GET", seg("blocks/latest"), q("order=random"))).toMatchObject({ ok: false, status: 400 });
    expect(allow("GET", seg("blocks/latest"), q("page=0"))).toMatchObject({ ok: false, status: 400 });
    expect(allow("GET", seg("blocks/latest"), q("page=1&page=2"))).toMatchObject({ ok: false, status: 400 });
    expect(allow("GET", seg("blocks/latest"), q("constructor=1"))).toMatchObject({ ok: false, status: 400 });
  });

  it("refuses endpoints outside the list, and path tricks", () => {
    expect(allow("GET", seg("accounts/stake_test1xyz"), q())).toMatchObject({ ok: false, status: 404 });
    expect(allow("GET", seg("pools"), q())).toMatchObject({ ok: false, status: 404 });
    expect(allow("GET", ["..", "etc"], q())).toMatchObject({ ok: false, status: 400 });
    expect(allow("GET", ["blocks", "latest%2F.."], q())).toMatchObject({ ok: false, status: 400 });
    expect(allow("DELETE", seg("blocks/latest"), q())).toMatchObject({ ok: false, status: 404 });
    expect(allow("POST", seg("blocks/latest"), q(), "application/json")).toMatchObject({ ok: false });
  });

  it("checks a POST's content type and caps its body", () => {
    expect(allow("POST", seg("tx/submit"), q(), "application/cbor")).toMatchObject({ ok: true, maxBody: 32768 });
    expect(allow("POST", seg("tx/submit"), q(), "application/cbor; charset=binary")).toMatchObject({
      ok: true,
      contentType: "application/cbor",
    });
    expect(allow("POST", seg("tx/submit"), q(), "text/plain")).toMatchObject({ ok: false, status: 415 });
    expect(allow("GET", seg("tx/submit"), q())).toMatchObject({ ok: false, status: 404 });
  });
});

describe("fromThisApp", () => {
  const none = new Set<string>();
  it("accepts loopback hosts and same-origin posts only", () => {
    expect(fromThisApp("GET", "127.0.0.1:3000", null, null, none)).toBe(true);
    expect(fromThisApp("GET", "localhost:3000", null, null, none)).toBe(true);
    expect(fromThisApp("GET", "evil.example", null, null, none)).toBe(false);
    expect(fromThisApp("GET", null, null, null, none)).toBe(false);
    expect(fromThisApp("POST", "127.0.0.1:3000", "http://127.0.0.1:3000", null, none)).toBe(true);
    expect(fromThisApp("POST", "127.0.0.1:3000", "https://evil.example", null, none)).toBe(false);
    expect(fromThisApp("POST", "127.0.0.1:3000", null, null, none)).toBe(false);
  });

  it("accepts the deployment's own hosts, and no other", () => {
    const hosts = allowedHosts({
      VERCEL_PROJECT_PRODUCTION_URL: "kmproof.vercel.app",
      VERCEL_URL: "kmproof-abc123.vercel.app",
      KMPROOF_ALLOWED_HOSTS: "https://KmProof.example/, other.example",
    } as unknown as NodeJS.ProcessEnv);
    expect([...hosts].sort()).toEqual([
      "kmproof-abc123.vercel.app",
      "kmproof.example",
      "kmproof.vercel.app",
      "other.example",
    ]);
    expect(fromThisApp("GET", "kmproof.vercel.app", null, "same-origin", hosts)).toBe(true);
    expect(fromThisApp("POST", "kmproof.vercel.app", "https://kmproof.vercel.app", "same-origin", hosts)).toBe(true);
    expect(fromThisApp("GET", "evil.vercel.app", null, null, hosts)).toBe(false);
    expect(fromThisApp("POST", "kmproof.vercel.app", "https://evil.vercel.app", null, hosts)).toBe(false);
  });

  it("refuses a browser request from another site", () => {
    expect(fromThisApp("GET", "127.0.0.1:3000", null, "cross-site", none)).toBe(false);
    expect(fromThisApp("GET", "127.0.0.1:3000", null, "same-site", none)).toBe(false);
    expect(fromThisApp("GET", "127.0.0.1:3000", null, "same-origin", none)).toBe(true);
  });
});
