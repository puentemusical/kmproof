import type { Utxo } from "@meshsdk/core";
import type { KmProofContract } from "kmproof-off-chain";

import type { KnownAccount } from "@/lib/accounts";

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
