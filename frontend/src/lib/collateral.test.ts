import type { Utxo } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { lovelaceOnly, NoCollateralError, pickCollateral, resolveCollateral } from "./collateral";

const ADDR = "addr_test1qzansucpxs762svurprzv5053h3ysnq2mhssfuxt37fml7asja4cay88aje506nryulsvf6ketp72lf8752s6fqqgcjqk298gr";
const TOKEN = `${"ab".repeat(28)}746f6b656e`;

function utxo(id: string, lovelace: bigint, extra: Record<string, bigint> = {}): Utxo {
  return { txHash: id.repeat(64).slice(0, 64), outputIndex: 0, address: ADDR, value: { lovelace, ...extra } } as Utxo;
}

describe("pickCollateral", () => {
  it("takes the smallest lovelace-only UTxO of at least 5 ADA", () => {
    const chosen = pickCollateral([utxo("a", 9_000_000n), utxo("b", 5_000_000n), utxo("c", 120_000_000n)]);
    expect(chosen?.value.lovelace).toBe(5_000_000n);
  });

  it("skips UTxOs with tokens, and those under 5 ADA", () => {
    const withToken = utxo("a", 50_000_000n, { [TOKEN]: 1n });
    expect(lovelaceOnly(withToken)).toBe(false);
    expect(pickCollateral([withToken, utxo("b", 4_999_999n)])).toBeNull();
    expect(pickCollateral([withToken, utxo("c", 7_000_000n)])?.txHash.startsWith("c")).toBe(true);
  });

  it("breaks ties by out ref", () => {
    expect(pickCollateral([utxo("d", 6_000_000n), utxo("c", 6_000_000n)])?.txHash.startsWith("c")).toBe(true);
  });
});

describe("resolveCollateral", () => {
  const utxos = async () => [utxo("e", 8_000_000n)];

  it("picks from the account when the wallet has no collateral", async () => {
    for (const api of [{}, { getCollateral: async () => [] }, { getCollateral: async () => null }]) {
      const c = await resolveCollateral(api, utxos);
      expect(c).toMatchObject({ source: "chosen" });
      expect(c.utxo.value.lovelace).toBe(8_000_000n);
    }
  });

  it("picks from the account when getCollateral fails", async () => {
    const api = { getCollateral: async () => Promise.reject(new Error("Failed to set collateral")) };
    expect((await resolveCollateral(api, utxos)).source).toBe("chosen");
  });

  it("says so when nothing qualifies", async () => {
    await expect(resolveCollateral({}, async () => [utxo("f", 2_000_000n)])).rejects.toBeInstanceOf(NoCollateralError);
  });
});
