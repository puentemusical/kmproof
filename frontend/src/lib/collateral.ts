// Collateral for the transactions that run the script (register, approve,
// reject, reclaim). Some wallets cannot set one (Lace may fail with "Failed to
// set collateral"), so the app does not depend on it: it uses the wallet's own
// collateral when it has one, and otherwise picks a UTxO of the account that
// holds only ADA and at least 2 ADA. The builder keeps that UTxO out of the
// transaction's inputs when the others can pay, so it stays for the next one. The transaction states a collateral return,
// so only what the fee needs is at stake (about 0.5 tADA), and only if a script
// failed, which the builder rules out by evaluating the scripts before signing.

import { toUtxo, type Utxo } from "@meshsdk/core";

/**
 * The least a chosen collateral UTxO holds: enough for any KmProof
 * transaction's collateral (about 0.5 tADA) with room, and small enough that a
 * modest top-up creates one.
 */
export const MIN_COLLATERAL = 2_000_000n;

export function lovelaceOnly(u: Utxo): boolean {
  return Object.entries(u.value).every(([unit, qty]) => unit === "lovelace" || qty === 0n);
}

/**
 * The UTxO to put up: lovelace only, at least MIN_COLLATERAL, the smallest
 * such (it ties up the least); ties by out ref. Null when there is none.
 */
export function pickCollateral(utxos: readonly Utxo[]): Utxo | null {
  const usable = utxos.filter(
    (u) => !u.datum && !u.script && lovelaceOnly(u) && u.value.lovelace >= MIN_COLLATERAL,
  );
  usable.sort((a, b) =>
    a.value.lovelace !== b.value.lovelace
      ? a.value.lovelace < b.value.lovelace
        ? -1
        : 1
      : `${a.txHash}#${a.outputIndex}`.localeCompare(`${b.txHash}#${b.outputIndex}`),
  );
  return usable[0] ?? null;
}

/** No UTxO the account could put up as collateral. */
export class NoCollateralError extends Error {
  constructor() {
    super("no lovelace-only UTxO of at least 2 ADA for collateral");
    this.name = "NoCollateralError";
  }
}

export type Collateral = { utxo: Utxo; source: "wallet" | "chosen" };

type CollateralWallet = { getCollateral?: (params?: unknown) => Promise<unknown> };

/** The wallet's own collateral (CIP-30 getCollateral), or null when it has none or fails. */
async function walletCollateral(api: CollateralWallet): Promise<Utxo | null> {
  if (typeof api.getCollateral !== "function") return null;
  try {
    const answer = await api.getCollateral();
    if (!Array.isArray(answer) || answer.length === 0) return null;
    return toUtxo(answer[0] as string);
  } catch {
    return null;
  }
}

/**
 * The collateral to use: the wallet's own when getCollateral gives one, else
 * one picked from `utxos` (the account's UTxOs). Throws NoCollateralError.
 */
export async function resolveCollateral(
  api: CollateralWallet,
  utxos: () => Promise<readonly Utxo[]>,
): Promise<Collateral> {
  const own = await walletCollateral(api);
  if (own) return { utxo: own, source: "wallet" };
  const chosen = pickCollateral(await utxos());
  if (!chosen) throw new NoCollateralError();
  return { utxo: chosen, source: "chosen" };
}
