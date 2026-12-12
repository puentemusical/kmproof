// The accounts connected in this browser: public data only (address and
// payment key hash), kept in localStorage (per origin). They let the funder
// pick a worker or a verifier. Payouts do not use them: the contract finds each
// party's full address in the chain's history (payoutAddressOf).

export type KnownAccount = { address: string; key: string; lastSeen: number };

const STORAGE = "kmproof.accounts";
const MAX = 12;

export function knownAccounts(): KnownAccount[] {
  try {
    const list = JSON.parse(localStorage.getItem(STORAGE) ?? "[]") as KnownAccount[];
    return Array.isArray(list) ? list.filter((a) => a && a.address && a.key) : [];
  } catch {
    return [];
  }
}

export function rememberAccount(address: string, key: string): KnownAccount[] {
  const rest = knownAccounts().filter((a) => a.key !== key);
  const list = [{ address, key, lastSeen: Date.now() }, ...rest].slice(0, MAX);
  localStorage.setItem(STORAGE, JSON.stringify(list));
  return list;
}
