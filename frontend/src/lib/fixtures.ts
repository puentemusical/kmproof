// Test fixtures: KmProof UTxOs as listUtxos returns them.

import type { AllowanceDatum, KmProofUtxo, VisitDatum } from "kmproof-off-chain";

export const F = "f".repeat(56);
export const W = "a".repeat(56);
export const V = "b".repeat(56);
export const OTHER = "c".repeat(56);
export const SITE = "5052452d303031";

export function allowance(patch: Partial<AllowanceDatum> = {}, lovelace = 4_359_350n): KmProofUtxo<AllowanceDatum> {
  return {
    utxo: { txHash: "1".repeat(64), outputIndex: 0, value: { lovelace } } as never,
    datum: {
      kind: "Allowance",
      funder: F,
      worker: W,
      destinations: [{ id: SITE, kmRoundTrip: 12n, verifier: V }],
      kmTotal: 27n,
      kmAvailable: 27n,
      rate: 100_000n,
      start: 1_000n,
      deadline: 2_000_000n,
      ...patch,
    },
  };
}

export function visit(patch: Partial<VisitDatum> = {}, lovelace = 2_613_680n): KmProofUtxo<VisitDatum> {
  return {
    utxo: { txHash: "2".repeat(64), outputIndex: 0, value: { lovelace } } as never,
    datum: {
      kind: "Visit",
      funder: F,
      worker: W,
      destinationId: SITE,
      verifier: V,
      km: 12n,
      amount: 1_200_000n,
      deposit: 1_413_680n,
      deadline: 2_000_000n,
      ...patch,
    },
  };
}
