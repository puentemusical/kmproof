import { datumToCbor, type AllowanceDatum, type VisitDatum } from "kmproof-off-chain";
import { describe, expect, it } from "vitest";

import { allowance, visit } from "./fixtures";
import { type BfTxIo, type BfTxUtxos, classify, createdByRegister } from "./txview";

const SCRIPT = "addr_test1wqh7afwykn744nccat4a83jct4ueas4eesan0qy82ph2rfcwpdp6j";
// Account 0 of the demo seed (payment key bb3873…bffb): plays the worker here.
const WORKER_ADDR =
  "addr_test1qzansucpxs762svurprzv5053h3ysnq2mhssfuxt37fml7asja4cay88aje506nryulsvf6ketp72lf8752s6fqqgcjqk298gr";
const WORKER = "bb387301343da5419c18462651f48de2484c0adde104f0cb8f93bffb";

const A: AllowanceDatum = { ...allowance().datum, worker: WORKER };
const Vd: VisitDatum = { ...visit().datum, worker: WORKER };

const at = (datum: AllowanceDatum | VisitDatum, lovelace: bigint): BfTxIo => ({
  address: SCRIPT,
  amount: [{ unit: "lovelace", quantity: lovelace.toString() }],
  inline_datum: datumToCbor(datum),
});
const pay = (address: string, lovelace: bigint): BfTxIo => ({
  address,
  amount: [{ unit: "lovelace", quantity: lovelace.toString() }],
});
const tx = (inputs: BfTxIo[], outputs: BfTxIo[]): BfTxUtxos => ({ hash: "9".repeat(64), inputs, outputs });

describe("classify", () => {
  it("reads an assign", () => {
    const [e] = classify(tx([pay(WORKER_ADDR, 10n)], [at(A, 4_359_350n)]), 1_000, SCRIPT);
    expect(e).toMatchObject({ kind: "assigned", lovelace: 4_359_350n, worker: WORKER });
  });

  it("reads a registration", () => {
    const after = { ...A, kmAvailable: 15n };
    const [e] = classify(tx([at(A, 4_359_350n)], [at(after, 3_159_350n), at(Vd, 2_613_680n)]), 1_000, SCRIPT);
    expect(e).toMatchObject({ kind: "registered", lovelace: 1_200_000n, km: 12n });
  });

  it("tells approve, reject and reclaim of a visit apart", () => {
    const approve = tx([at(Vd, 2_613_680n)], [pay(WORKER_ADDR, 2_613_680n)]);
    expect(classify(approve, 1_000, SCRIPT)[0]!.kind).toBe("approved");
    const reject = tx([at(Vd, 2_613_680n)], [pay(WORKER_ADDR, 1_413_680n)]);
    expect(classify(reject, 1_000, SCRIPT)[0]!.kind).toBe("rejected");
    expect(classify(reject, 3_000_000, SCRIPT)[0]!.kind).toBe("reclaimedVisit");
  });

  it("reads an allowance reclaim", () => {
    const [e] = classify(tx([at(A, 1_659_350n)], [pay(WORKER_ADDR, 1_400_000n)]), 3_000_000, SCRIPT);
    expect(e).toMatchObject({ kind: "reclaimedAllowance", lovelace: 1_659_350n });
  });

  it("ignores collateral and datums that do not decode", () => {
    const junk: BfTxIo = { ...pay(SCRIPT, 5n), inline_datum: "d87980" };
    expect(classify(tx([{ ...at(Vd, 1n), collateral: true }], [junk]), 1_000, SCRIPT)).toEqual([]);
  });
});

describe("createdByRegister", () => {
  it("accepts a visit created by spending its allowance", () => {
    expect(createdByRegister(tx([at(A, 4_359_350n)], [at(Vd, 2_613_680n)]), SCRIPT, Vd)).toBe(true);
  });

  it("refuses a visit locked directly, or from another allowance", () => {
    expect(createdByRegister(tx([pay(WORKER_ADDR, 9n)], [at(Vd, 2_613_680n)]), SCRIPT, Vd)).toBe(false);
    const other = { ...A, funder: "c".repeat(56) };
    expect(createdByRegister(tx([at(other, 4_359_350n)], [at(Vd, 2_613_680n)]), SCRIPT, Vd)).toBe(false);
  });
});
