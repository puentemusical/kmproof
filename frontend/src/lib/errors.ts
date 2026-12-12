// Turning a wallet, builder or ledger error into a message for the user.

import type { Messages } from "@/i18n";

import { NoCollateralError } from "./collateral";

/** The text of an error, its details included (no secret reaches the browser). */
export function errorText(err: unknown): string {
  if (err instanceof Error) {
    const details = (err as { details?: unknown }).details;
    const extra = details === undefined ? "" : ` ${safeJson(details)}`;
    return `${err.message}${extra}`;
  }
  if (err && typeof err === "object") {
    const o = err as { info?: string; message?: string; code?: number };
    return o.info ?? o.message ?? safeJson(err);
  }
  return String(err);
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  } catch {
    return String(value);
  }
}

/** Whether the user cancelled in the wallet (CIP-30 user-declined, or the wording wallets use). */
export function isDeclined(err: unknown): boolean {
  const code = (err as { code?: number } | null)?.code;
  const cause = (err as { cause?: unknown } | null)?.cause;
  const text = errorText(err);
  return (
    code === 2 ||
    code === -3 ||
    /declin|reject(ed)? by (the )?user|user (cancel|abort|reject)|cancel+ed|denied/i.test(text) ||
    (cause !== undefined && cause !== err && isDeclined(cause))
  );
}

export function describeError(err: unknown, t: Messages): string {
  if (err instanceof NoCollateralError) return t.collateral.missingBody;
  const text = errorText(err);
  if (isDeclined(err)) return t.errors.declined;
  if (/collateral/i.test(text)) return t.errors.collateral;
  if (/lovelace are missing|insufficient|not enough (funds|ada|lovelace)|UTxO Balance Insufficient/i.test(text)) {
    return t.errors.funds;
  }
  if (/OutsideValidityInterval|validity interval|expired/i.test(text)) return t.errors.expired;
  return t.errors.generic(text.length > 400 ? `${text.slice(0, 400)}…` : text);
}
