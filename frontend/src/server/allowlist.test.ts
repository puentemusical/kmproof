import { describe, expect, it } from "vitest";

import { allow, fromThisApp } from "./allowlist";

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
      "epochs/latest/parameters",
      "blocks/latest",
      `scripts/${"b".repeat(56)}/cbor`,
    ]) {
      expect(allow("GET", seg(path), q()).ok, path).toBe(true);
    }
  });

  it("keeps pagination and refuses any other query", () => {
    const ok = allow("GET", seg(`addresses/${SCRIPT}/utxos`), q("page=2&count=100&order=desc"));
    expect(ok).toMatchObject({ ok: true, query: "page=2&count=100&order=desc" });
    expect(allow("GET", seg("blocks/latest"), q("x=1"))).toMatchObject({ ok: false, status: 400 });
    expect(allow("GET", seg("blocks/latest"), q("page=../x"))).toMatchObject({ ok: false, status: 400 });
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
    expect(allow("POST", seg("tx/submit"), q(), "application/cbor")).toMatchObject({ ok: true, maxBody: 65536 });
    expect(allow("POST", seg("tx/submit"), q(), "text/plain")).toMatchObject({ ok: false, status: 415 });
    expect(allow("POST", seg("utils/txs/evaluate/utxos"), q(), "application/json; charset=utf-8")).toMatchObject({
      ok: true,
      contentType: "application/json",
    });
  });
});

describe("fromThisApp", () => {
  it("accepts loopback hosts and same-origin posts only", () => {
    expect(fromThisApp("GET", "127.0.0.1:3000", null)).toBe(true);
    expect(fromThisApp("GET", "localhost:3000", null)).toBe(true);
    expect(fromThisApp("GET", "evil.example", null)).toBe(false);
    expect(fromThisApp("GET", null, null)).toBe(false);
    expect(fromThisApp("POST", "127.0.0.1:3000", "http://127.0.0.1:3000")).toBe(true);
    expect(fromThisApp("POST", "127.0.0.1:3000", "https://evil.example")).toBe(false);
    expect(fromThisApp("POST", "127.0.0.1:3000", null)).toBe(false);
  });
});
