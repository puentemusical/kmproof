import {
  deserializeAddress,
  deserializeDatum,
  pubKeyAddress,
  serializeAddressObj,
  stringToHex,
} from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import {
  beforeDeadlineValidity,
  bundledBlueprint,
  checkAllowanceTerms,
  getBundledKmProofValidator,
  hasBundledBlueprint,
  KMPROOF_VALIDATOR,
  keyAddressAmong,
  keyAddressFromHistory,
  KmProofContract,
  planRegisterVisit,
  reclaimValidity,
  registerValidity,
  type SettingsRef,
  VALIDITY_WINDOW_MS,
} from "./contract.js";
import {
  type AllowanceDatum,
  datumFromCbor,
  datumToCbor,
  type KmProofRedeemer,
  LAYOUT,
  redeemerFromCbor,
  redeemerToCbor,
  type VisitDatum,
} from "./datum.js";
import { settingsRefFor } from "./settings.js";

// Unit tests: no wallet, no network. Script parameterisation, address
// derivation and the datum encoding are pure. The blueprint is bundled before
// tests run (the npm "pretest" hook), so the tests that need it run only once
// the on-chain component has been built.
const bundled = hasBundledBlueprint();

// --- Fixtures: the same terms as on-chain/lib/kmproof/fixtures.ak -------------

const FUNDER = "f1".repeat(28);
const WORKER = "b1".repeat(28);
const VERIFIER_A = "c1".repeat(28);
const VERIFIER_B = "c2".repeat(28);
const SCHOOL_A = stringToHex("SCH-001");
const SCHOOL_B = stringToHex("SCH-002");
const START = 1_767_225_600_000n; // 2026-01-01T00:00:00Z
const DEADLINE = 1_769_817_600_000n; // 30 days later
const DEPOSIT = 1_500_000n;

const ALLOWANCE: AllowanceDatum = {
  kind: "Allowance",
  funder: FUNDER,
  worker: WORKER,
  destinations: [
    { id: SCHOOL_A, kmRoundTrip: 120n, verifier: VERIFIER_A },
    { id: SCHOOL_B, kmRoundTrip: 80n, verifier: VERIFIER_B },
  ],
  kmTotal: 500n,
  kmAvailable: 500n,
  rate: 100_000n,
  start: START,
  deadline: DEADLINE,
};
const ALLOWANCE_LOVELACE = 52_000_000n; // 500 km * 0.1 ADA + 2 ADA reserve

const VISIT_A: VisitDatum = {
  kind: "Visit",
  funder: FUNDER,
  worker: WORKER,
  destinationId: SCHOOL_A,
  verifier: VERIFIER_A,
  km: 120n,
  amount: 12_000_000n,
  deposit: DEPOSIT,
  deadline: DEADLINE,
};

/** A Settings reference, distinct per `outputIndex` of its seed UTxO. */
function settingsRef(outputIndex: number): SettingsRef {
  return settingsRefFor(
    {
      seedUtxo: { txHash: "00".repeat(32), outputIndex },
      authKeyHash: "00".repeat(28),
      applyDelay: 0,
    },
    0,
  );
}

function offlineContract(settings: SettingsRef): KmProofContract {
  return new KmProofContract({
    // Address derivation does not touch these; cast for the offline test.
    provider: undefined as never,
    wallet: undefined as never,
    network: "preview",
    settings,
  });
}

/** Constructor index and field count of a CBOR datum or redeemer. */
function shape(cbor: string): { index: number; arity: number } {
  const d = deserializeDatum(cbor);
  return { index: Number(d.constructor), arity: d.fields.length };
}

// --- Script and address ---------------------------------------------------------

describe("kmproof script and address", () => {
  it.runIf(bundled)("bundles the kmproof validator from the blueprint", () => {
    expect(getBundledKmProofValidator().length).toBeGreaterThan(0);
  });

  it.runIf(bundled)("derives the script hash and an enterprise script address", () => {
    const contract = offlineContract(settingsRef(0));
    // Blake2b-224 script hash: 28 bytes, 56 hex chars.
    expect(contract.scriptHash).toMatch(/^[0-9a-f]{56}$/);
    // Preview is a test network: bech32 with the `addr_test` prefix.
    expect(contract.address.startsWith("addr_test")).toBe(true);
    // The address is that script, and carries no stake credential.
    const parts = deserializeAddress(contract.address);
    expect(parts.scriptHash).toBe(contract.scriptHash);
    expect(parts.pubKeyHash).toBe("");
    expect(parts.stakeCredentialHash).toBe("");
    expect(parts.stakeScriptCredentialHash).toBe("");
  });

  it.runIf(bundled)("derives the same address for the same Settings instance", () => {
    expect(offlineContract(settingsRef(0)).address).toBe(
      offlineContract(settingsRef(0)).address,
    );
  });

  it.runIf(bundled)("binds the address to the Settings instance", () => {
    // spec: "the kmproof script address is bound to one Settings instance".
    const a = offlineContract(settingsRef(0));
    const b = offlineContract(settingsRef(1));
    expect(b.scriptHash).not.toBe(a.scriptHash);
    expect(b.address).not.toBe(a.address);
  });
});

// --- Datum and redeemer encoding ----------------------------------------------

describe("datum and redeemer encoding", () => {
  it("round-trips an Allowance", () => {
    expect(datumFromCbor(datumToCbor(ALLOWANCE))).toEqual(ALLOWANCE);
  });

  it("round-trips a Visit", () => {
    expect(datumFromCbor(datumToCbor(VISIT_A))).toEqual(VISIT_A);
  });

  it("round-trips large and negative integers", () => {
    // On-chain Int is unbounded; decoding must not go through a JS number.
    const big = { ...VISIT_A, amount: 2n ** 70n, deposit: -1n };
    expect(datumFromCbor(datumToCbor(big))).toEqual(big);
  });

  it("encodes Allowance as Constr 0 and Visit as Constr 1, 8 fields each", () => {
    expect(shape(datumToCbor(ALLOWANCE))).toEqual({ index: 0, arity: 8 });
    expect(shape(datumToCbor(VISIT_A))).toEqual({ index: 1, arity: 8 });
  });

  it("round-trips every redeemer with indices 0-3", () => {
    const redeemers: KmProofRedeemer[] = [
      { kind: "RegisterVisit", destinationId: SCHOOL_A },
      { kind: "Approve" },
      { kind: "Reject" },
      { kind: "Reclaim" },
    ];
    redeemers.forEach((r, i) => {
      const cbor = redeemerToCbor(r);
      expect(redeemerFromCbor(cbor)).toEqual(r);
      expect(shape(cbor).index).toBe(i);
    });
  });

  it("normalises hex to lower case", () => {
    const upper = { ...VISIT_A, funder: FUNDER.toUpperCase() };
    expect(datumFromCbor(datumToCbor(upper)).funder).toBe(FUNDER);
  });

  it("refuses a key hash that is not 28 bytes", () => {
    expect(() => datumToCbor({ ...VISIT_A, worker: "abcd" })).toThrow(/28-byte/);
  });

  it("refuses to decode a malformed datum", () => {
    // A Visit-shaped datum with constructor 2, and one with a missing field.
    expect(() => datumFromCbor(redeemerToCbor({ kind: "Reject" }))).toThrow(
      /unknown constructor 2/,
    );
    expect(() => datumFromCbor(redeemerToCbor({ kind: "Approve" }))).toThrow(
      /expected constructor 1 with 8 fields/,
    );
  });

  it.runIf(bundled)("matches the blueprint's constructor indices and field order", () => {
    // The encoder's LAYOUT against the CIP-57 schema the on-chain build wrote:
    // reordering a field in types.ak without updating datum.ts fails here.
    type Constructor = { title: string; index: number; fields: { title: string }[] };
    const definitions = bundledBlueprint!.definitions as Record<
      string,
      { anyOf: Constructor[] }
    >;
    const schema = (name: string) => definitions[`kmproof/types/${name}`]!.anyOf;
    const constructors = [
      ...schema("Datum"),
      ...schema("Redeemer"),
      ...schema("Destination"),
    ];
    for (const c of constructors) {
      const layout = LAYOUT[c.title as keyof typeof LAYOUT];
      expect(layout, `LAYOUT has no ${c.title}`).toBeDefined();
      expect({ index: c.index, fields: c.fields.map((f) => f.title) }).toEqual({
        index: layout.index,
        fields: [...layout.fields],
      });
    }
    expect(constructors).toHaveLength(Object.keys(LAYOUT).length);
  });

  it.runIf(bundled)("names the validator as the blueprint does", () => {
    const titles = bundledBlueprint!.validators.map((v) => v.title);
    expect(titles.some((t) => t.endsWith(`.${KMPROOF_VALIDATOR}`))).toBe(true);
  });
});

// --- Pure rules the builders apply --------------------------------------------

describe("register visit plan", () => {
  it("splits the allowance as R7 and R8 ask", () => {
    const plan = planRegisterVisit(ALLOWANCE, ALLOWANCE_LOVELACE, SCHOOL_A, DEPOSIT);
    expect(plan.allowance).toEqual({ ...ALLOWANCE, kmAvailable: 380n });
    expect(plan.allowanceLovelace).toBe(ALLOWANCE_LOVELACE - 12_000_000n);
    expect(plan.visit).toEqual(VISIT_A);
    expect(plan.visitLovelace).toBe(12_000_000n + DEPOSIT);
  });

  it("takes the km and the verifier from the allowance (R3)", () => {
    const plan = planRegisterVisit(ALLOWANCE, ALLOWANCE_LOVELACE, SCHOOL_B, DEPOSIT);
    expect(plan.visit.km).toBe(80n);
    expect(plan.visit.verifier).toBe(VERIFIER_B);
  });

  it("refuses an unknown destination, too many km, or a negative deposit", () => {
    expect(() =>
      planRegisterVisit(ALLOWANCE, ALLOWANCE_LOVELACE, stringToHex("SCH-999"), DEPOSIT),
    ).toThrow(/not in this allowance/);
    expect(() =>
      planRegisterVisit({ ...ALLOWANCE, kmAvailable: 119n }, ALLOWANCE_LOVELACE, SCHOOL_A, DEPOSIT),
    ).toThrow(/Not enough km/);
    expect(() => planRegisterVisit(ALLOWANCE, ALLOWANCE_LOVELACE, SCHOOL_A, -1n)).toThrow(
      /negative/,
    );
  });

  it("checks the terms of a new allowance", () => {
    expect(() => checkAllowanceTerms(ALLOWANCE)).not.toThrow();
    expect(() => checkAllowanceTerms({ ...ALLOWANCE, destinations: [] })).toThrow();
    expect(() => checkAllowanceTerms({ ...ALLOWANCE, rate: 0n })).toThrow();
    expect(() => checkAllowanceTerms({ ...ALLOWANCE, deadline: START })).toThrow();
    expect(() =>
      checkAllowanceTerms({
        ...ALLOWANCE,
        destinations: [ALLOWANCE.destinations[0]!, ALLOWANCE.destinations[0]!],
      }),
    ).toThrow(/unique/);
  });
});

describe("validity ranges", () => {
  const inPeriod = Number(START) + 86_400_000;

  it("gives Register both bounds, inside the period (R5)", () => {
    expect(registerValidity(inPeriod, START, DEADLINE)).toEqual({
      from: inPeriod,
      until: inPeriod + VALIDITY_WINDOW_MS,
    });
    // Near the deadline the range is cut at the deadline.
    const late = Number(DEADLINE) - 60_000;
    expect(registerValidity(late, START, DEADLINE).until).toBe(Number(DEADLINE));
    expect(() => registerValidity(Number(START) - 1, START, DEADLINE)).toThrow(/not started/);
    expect(() => registerValidity(Number(DEADLINE), START, DEADLINE)).toThrow(/passed/);
  });

  it("gives Approve and Reject both bounds, up to the deadline (A3, J2)", () => {
    const range = beforeDeadlineValidity(inPeriod, DEADLINE);
    expect(range.from).toBe(inPeriod);
    expect(range.until).toBeLessThanOrEqual(Number(DEADLINE));
    expect(() => beforeDeadlineValidity(Number(DEADLINE) + 1, DEADLINE)).toThrow(/passed/);
  });

  it("gives Reclaim a lower bound strictly after the deadline (C2)", () => {
    expect(reclaimValidity(Number(DEADLINE) + 1, DEADLINE)).toEqual({
      from: Number(DEADLINE) + 1,
    });
    expect(() => reclaimValidity(Number(DEADLINE), DEADLINE)).toThrow(/after the deadline/);
  });
});

// --- Payout addresses from history ------------------------------------------------

describe("payout addresses from the chain's history", () => {
  // Account 0 (funder) and account 1 (worker) of a demo seed, base addresses;
  // the worker's key alone as an enterprise address; the kmproof script.
  const FUNDER_BASE =
    "addr_test1qzansucpxs762svurprzv5053h3ysnq2mhssfuxt37fml7asja4cay88aje506nryulsvf6ketp72lf8752s6fqqgcjqk298gr";
  const WORKER_BASE =
    "addr_test1qrrn7z3mzfwht2mzg43w942yzg6n6defcf28xmj6y70kjpn5lvhrtyzkfdl2fl53hr0vpdykf2z963c6gd3pez8xas4qpuelu3";
  const FUNDER = deserializeAddress(FUNDER_BASE).pubKeyHash;
  const WORKER = deserializeAddress(WORKER_BASE).pubKeyHash;
  const SCRIPT = "addr_test1wqh7afwykn744nccat4a83jct4ueas4eesan0qy82ph2rfcwpdp6j";
  const SCRIPT_HASH = deserializeAddress(SCRIPT).scriptHash;
  const WORKER_ENTERPRISE = serializeAddressObj(pubKeyAddress(WORKER), 0);

  const h = (c: string) => c.repeat(64);
  // assign (a) -> register (b) -> register (c): each register spends the
  // allowance the transaction before it made, and is paid by the worker.
  const history: Record<string, { inputs: object[] }> = {
    [h("a")]: { inputs: [{ address: FUNDER_BASE, tx_hash: h("0"), output_index: 0 }] },
    [h("b")]: {
      inputs: [
        { address: SCRIPT, tx_hash: h("a"), output_index: 0 },
        { address: WORKER_BASE, tx_hash: h("1"), output_index: 0 },
      ],
    },
    [h("c")]: {
      inputs: [
        { address: SCRIPT, tx_hash: h("b"), output_index: 0 },
        { address: WORKER_BASE, tx_hash: h("b"), output_index: 2 },
        { address: FUNDER_BASE, tx_hash: h("9"), output_index: 0, reference: true },
      ],
    },
  };
  const calls: string[] = [];
  const fetcher = {
    get: async (url: string) => {
      calls.push(url);
      const hash = url.split("/")[1]!;
      if (!(hash in history)) throw new Error("404");
      return history[hash];
    },
  };

  it("prefers the address with a stake credential", () => {
    const inputs = [{ address: WORKER_ENTERPRISE }, { address: WORKER_BASE }];
    expect(keyAddressAmong(inputs, WORKER)).toBe(WORKER_BASE);
    expect(keyAddressAmong([{ address: WORKER_ENTERPRISE }], WORKER)).toBe(WORKER_ENTERPRISE);
    expect(keyAddressAmong([{ address: SCRIPT }, { address: FUNDER_BASE }], WORKER)).toBeUndefined();
  });

  it("skips reference inputs: they are reads, not the key spending", () => {
    expect(keyAddressAmong([{ address: FUNDER_BASE, reference: true }], FUNDER)).toBeUndefined();
  });

  it("finds a visit's worker in the RegisterVisit that created it", async () => {
    calls.length = 0;
    expect(await keyAddressFromHistory(fetcher, SCRIPT_HASH, h("c"), WORKER)).toBe(WORKER_BASE);
    expect(calls).toEqual([`txs/${h("c")}/utxos`]);
  });

  it("walks the allowance chain back to the Assign for the funder", async () => {
    calls.length = 0;
    expect(await keyAddressFromHistory(fetcher, SCRIPT_HASH, h("c"), FUNDER)).toBe(FUNDER_BASE);
    expect(calls).toHaveLength(3);
  });

  it("gives up after the hop limit, or when the chain ends", async () => {
    expect(await keyAddressFromHistory(fetcher, SCRIPT_HASH, h("c"), FUNDER, 2)).toBeUndefined();
    const other = "ab".repeat(28);
    expect(await keyAddressFromHistory(fetcher, SCRIPT_HASH, h("c"), other)).toBeUndefined();
  });

  it("pays the enterprise address when the history cannot be read", async () => {
    const contract = new KmProofContract({
      provider: { get: async () => Promise.reject(new Error("down")) } as never,
      network: "preprod",
      wallet: undefined as never,
      settings: settingsRefFor(
        { seedUtxo: { txHash: h("5"), outputIndex: 0 }, authKeyHash: FUNDER, applyDelay: 0 },
        0,
      ),
    });
    const visit = { txHash: h("c"), outputIndex: 1, address: SCRIPT, value: { lovelace: 2_613_680n } };
    expect(await contract.payoutAddressOf(visit, WORKER)).toBe(WORKER_ENTERPRISE);
  });
});
