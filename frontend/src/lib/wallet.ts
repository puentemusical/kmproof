// CIP-30 wallets (Lace first). The enabled API is what KmProofContract signs
// with: Mesh's TxWallet accepts a CIP-30 API as it is.

import type { TxWallet } from "@meshsdk/core";

export type Cip30Api = TxWallet & {
  getNetworkId(): Promise<number>;
  getChangeAddress(): Promise<string>;
};

type Cip30Entry = {
  name?: string;
  icon?: string;
  apiVersion?: string;
  enable(): Promise<Cip30Api>;
  isEnabled?(): Promise<boolean>;
};

export type WalletInfo = { id: string; name: string; icon?: string };

function injected(): Record<string, Cip30Entry> {
  if (typeof window === "undefined") return {};
  return ((window as unknown as { cardano?: Record<string, Cip30Entry> }).cardano ?? {}) as Record<
    string,
    Cip30Entry
  >;
}

/** The CIP-30 wallets injected in this browser, Lace first. */
export function availableWallets(): WalletInfo[] {
  const seen = new Set<string>();
  const list: WalletInfo[] = [];
  for (const [id, entry] of Object.entries(injected())) {
    if (!entry || typeof entry.enable !== "function" || !entry.name) continue;
    const key = entry.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ id, name: entry.name, icon: entry.icon });
  }
  return list.sort((a, b) => Number(b.id === "lace") - Number(a.id === "lace") || a.name.localeCompare(b.name));
}

export class WrongNetworkError extends Error {}

/** Ask the wallet for access, and check it is on a testnet (network id 0). */
export async function enableWallet(id: string): Promise<Cip30Api> {
  const entry = injected()[id];
  if (!entry) throw new Error(`Wallet ${id} not found`);
  const api = await entry.enable();
  if ((await api.getNetworkId()) !== 0) throw new WrongNetworkError("wrong network");
  return api;
}

/** Whether the wallet already granted access (to reconnect without a prompt). */
export async function wasEnabled(id: string): Promise<boolean> {
  try {
    return (await injected()[id]?.isEnabled?.()) ?? false;
  } catch {
    return false;
  }
}

const LAST_WALLET = "kmproof.wallet";

export const lastWallet = {
  get: (): string | null => (typeof localStorage === "undefined" ? null : localStorage.getItem(LAST_WALLET)),
  set: (id: string | null) => {
    if (id) localStorage.setItem(LAST_WALLET, id);
    else localStorage.removeItem(LAST_WALLET);
  },
};
