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
};
