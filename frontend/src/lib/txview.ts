// Reading a transaction's inputs and outputs as Blockfrost returns them
// (txs/{hash}/utxos), and classifying what it did to KmProof UTxOs. Pure: the
// fetching is in activity.ts.

import { deserializeAddress } from "@meshsdk/core";
import { datumFromCbor, type KmProofDatum, type VisitDatum } from "kmproof-off-chain";

export type BfAmount = { unit: string; quantity: string };
export type BfTxIo = {
  address: string;
  amount: BfAmount[];
  inline_datum?: string | null;
  collateral?: boolean;
  reference?: boolean;
  tx_hash?: string;
  output_index?: number;
};
export type BfTxUtxos = { hash: string; inputs: BfTxIo[]; outputs: BfTxIo[] };

export function lovelaceOf(io: BfTxIo): bigint {
  return BigInt(io.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
}

function datumOf(io: BfTxIo): KmProofDatum | undefined {
  if (!io.inline_datum) return undefined;
  try {
    return datumFromCbor(io.inline_datum);
  } catch {
    return undefined;
  }
}

function keyOf(address: string): string | undefined {
  try {
    return deserializeAddress(address).pubKeyHash || undefined;
  } catch {
    return undefined;
  }
}

type ScriptIo = { io: BfTxIo; datum: KmProofDatum };

function scriptSide(list: BfTxIo[], scriptAddress: string): ScriptIo[] {
  const found: ScriptIo[] = [];
  for (const io of list) {
    if (io.collateral || io.reference || io.address !== scriptAddress) continue;
    const datum = datumOf(io);
    if (datum) found.push({ io, datum });
  }
  return found;
}

/**
 * Whether the transaction that created a visit spent an allowance of the same
 * funder and worker: the check the spec leaves pending for listings
 * ("Unchecked creation"). A visit locked directly fails it.
 */
export function createdByRegister(tx: BfTxUtxos, scriptAddress: string, visit: VisitDatum): boolean {
  return scriptSide(tx.inputs, scriptAddress).some(
    ({ datum }) =>
      datum.kind === "Allowance" &&
      datum.funder === visit.funder &&
      datum.worker === visit.worker &&
      datum.deadline === visit.deadline &&
      datum.destinations.some((d) => d.id === visit.destinationId && d.verifier === visit.verifier),
  );
}

export type ActivityKind =
  | "assigned"
  | "registered"
  | "approved"
  | "rejected"
  | "reclaimedVisit"
  | "reclaimedAllowance";

export type ActivityEvent = {
  kind: ActivityKind;
  txHash: string;
  /** Block time, POSIX ms. */
  time: number;
  funder: string;
  worker: string;
  verifier?: string;
  destinationId?: string;
  km?: bigint;
  /** The lovelace the event moved: locked, reserved, paid or recovered. */
  lovelace: bigint;
  deposit?: bigint;
};

/** What a transaction did at the script address, as zero or more events. */
export function classify(tx: BfTxUtxos, timeMs: number, scriptAddress: string): ActivityEvent[] {
  const ins = scriptSide(tx.inputs, scriptAddress);
  const outs = scriptSide(tx.outputs, scriptAddress);
  const base = { txHash: tx.hash, time: timeMs };
  const events: ActivityEvent[] = [];

  const allowanceIn = ins.find((x) => x.datum.kind === "Allowance");
  const visitOut = outs.find((x) => x.datum.kind === "Visit");

  if (allowanceIn && visitOut && visitOut.datum.kind === "Visit") {
    const v = visitOut.datum;
    events.push({
      ...base,
      kind: "registered",
      funder: v.funder,
      worker: v.worker,
      verifier: v.verifier,
      destinationId: v.destinationId,
      km: v.km,
      lovelace: v.amount,
      deposit: v.deposit,
    });
    return events;
  }

  if (ins.length === 0) {
    for (const { io, datum } of outs) {
      if (datum.kind !== "Allowance") continue;
      events.push({ ...base, kind: "assigned", funder: datum.funder, worker: datum.worker, lovelace: lovelaceOf(io) });
    }
    return events;
  }

  for (const { io, datum } of ins) {
    if (datum.kind === "Allowance") {
      if (outs.length === 0) {
        events.push({
          ...base,
          kind: "reclaimedAllowance",
          funder: datum.funder,
          worker: datum.worker,
          lovelace: lovelaceOf(io),
        });
      }
      continue;
    }
    const paidToWorker = tx.outputs
      .filter((o) => !o.collateral && keyOf(o.address) === datum.worker)
      .reduce((sum, o) => sum + lovelaceOf(o), 0n);
    const kind: ActivityKind =
      paidToWorker >= datum.amount + datum.deposit
        ? "approved"
        : timeMs <= Number(datum.deadline)
          ? "rejected"
          : "reclaimedVisit";
    events.push({
      ...base,
      kind,
      funder: datum.funder,
      worker: datum.worker,
      verifier: datum.verifier,
      destinationId: datum.destinationId,
      km: datum.km,
      lovelace: datum.amount,
      deposit: datum.deposit,
    });
  }
  return events;
}

/** Whether an event involves a key, in any role. */
export function involves(event: ActivityEvent, key: string): boolean {
  return event.funder === key || event.worker === key || event.verifier === key;
}
