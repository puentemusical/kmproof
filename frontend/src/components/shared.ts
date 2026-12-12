import type { BuiltTx, Utxo } from "@meshsdk/core";
import type { KmProofContract } from "kmproof-off-chain";

import type { KnownAccount } from "@/lib/accounts";
import { shorten } from "@/lib/format";

/** What every role view receives. */
export type ViewContext = {
  /** The connected payment key hash. */
  self: string;
  contract: KmProofContract;
  /** Settings' pause flag; true while unknown, to be safe. */
  paused: boolean;
  /** Wall-clock now, POSIX ms (refreshed every few seconds). */
  now: number;
  accounts: KnownAccount[];
  /**
   * The collateral for a script transaction, read fresh from the wallet each
   * time (see lib/collateral.ts). Throws NoCollateralError when there is none.
   */
  collateral: () => Promise<Utxo>;
};

/** The address an output labelled `label` pays, shortened ("—" if none). */
export function payee(built: BuiltTx, label: string): string {
  const address = built.outputs.find((o) => o.label === label)?.address;
  return address ? shorten(address, 14, 8) : "—";
}
