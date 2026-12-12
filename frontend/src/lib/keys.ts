// Payment key hashes: the identity of every actor in a KmProof datum.

import { deserializeAddress } from "@meshsdk/core";

const KEY_HASH = /^[0-9a-f]{56}$/;

/**
 * The payment key hash in an address or a bare key hash; null for anything
 * else (a script address, a mainnet address, malformed text).
 */
export function keyHashOf(input: string): string | null {
  const text = input.trim();
  if (KEY_HASH.test(text.toLowerCase())) return text.toLowerCase();
  if (!text.startsWith("addr_test1")) return null;
  try {
    const { pubKeyHash } = deserializeAddress(text);
    return pubKeyHash && KEY_HASH.test(pubKeyHash) ? pubKeyHash : null;
  } catch {
    return null;
  }
}
