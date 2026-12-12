import { describe, expect, it } from "vitest";

import { allowance, F, OTHER, V, visit, W } from "./fixtures";
import { dataFor, rolesOf, visibleRoles, wellFormedAllowance, wellFormedVisit } from "./roles";

describe("rolesOf", () => {
  const utxos = [allowance(), visit()];

  it("finds each actor's role from the datums", () => {
    expect(rolesOf(F, utxos)).toEqual(["funder"]);
    expect(rolesOf(W, utxos)).toEqual(["worker"]);
    expect(rolesOf(V, utxos)).toEqual(["verifier"]);
    expect(rolesOf(OTHER, utxos)).toEqual([]);
  });

  it("makes a destination's verifier a verifier before any visit", () => {
    expect(rolesOf(V, [allowance()])).toEqual(["verifier"]);
  });

  it("lists several roles in a fixed order", () => {
    const self = [allowance({ funder: W, worker: W, destinations: [{ id: "01", kmRoundTrip: 1n, verifier: W }] })];
    expect(rolesOf(W, self)).toEqual(["funder", "worker", "verifier"]);
  });

  it("always offers the funder tab", () => {
    expect(visibleRoles([])).toEqual(["funder"]);
    expect(visibleRoles(["verifier"])).toEqual(["funder", "verifier"]);
  });
});

describe("dataFor", () => {
  it("splits UTxOs by role", () => {
    const d = dataFor(V, [allowance(), visit(), visit({ verifier: OTHER })]);
    expect(d.verifier.visits).toHaveLength(1);
    expect(d.verifier.allowances).toHaveLength(1);
    expect(d.funder.allowances).toHaveLength(0);
  });
});

describe("well-formed checks", () => {
  it("accepts what the protocol creates", () => {
    expect(wellFormedAllowance(allowance())).toBe(true);
    expect(wellFormedVisit(visit())).toBe(true);
  });

  it("refuses inconsistent datums and short values", () => {
    expect(wellFormedAllowance(allowance({ kmAvailable: 30n }))).toBe(false);
    expect(wellFormedAllowance(allowance({}, 1_000_000n))).toBe(false);
    expect(wellFormedAllowance(allowance({ rate: 0n }))).toBe(false);
    expect(wellFormedAllowance(allowance({ destinations: [] }))).toBe(false);
    expect(wellFormedVisit(visit({}, 1_000_000n))).toBe(false);
  });
});
