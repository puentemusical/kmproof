// Fetching what the views show beyond the current UTxOs: the origin of each
// visit, and the recent transactions at the script address. Transactions are
// immutable, so their inputs and outputs are cached for the session.

import type { KmProofUtxo } from "kmproof-off-chain";

import type { Chain } from "./chain";
import { isAllowance, isVisit, wellFormedAllowance, wellFormedVisit } from "./roles";
import { type ActivityEvent, type BfTxUtxos, classify, createdByRegister } from "./txview";

const txCache = new Map<string, Promise<BfTxUtxos>>();

function txUtxos(chain: Chain, hash: string): Promise<BfTxUtxos> {
  let found = txCache.get(hash);
  if (!found) {
    found = chain.provider.get(`txs/${hash}/utxos`) as Promise<BfTxUtxos>;
    found.catch(() => txCache.delete(hash));
    txCache.set(hash, found);
  }
  return found;
}

/** Run `fn` over `items`, at most `limit` at a time (the provider rate-limits). */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/**
 * The UTxOs the views may show: well-formed allowances, and well-formed visits
 * whose creating transaction spent an allowance. The rest is counted, not
 * shown (spec, "Unchecked creation").
 */
export async function trustedUtxos(
  chain: Chain,
  utxos: KmProofUtxo[],
): Promise<{ shown: KmProofUtxo[]; hidden: number }> {
  const checks = await mapLimit(utxos, 4, async (u) => {
    if (isAllowance(u)) return wellFormedAllowance(u);
    if (isVisit(u)) {
      if (!wellFormedVisit(u)) return false;
      const tx = await txUtxos(chain, u.utxo.txHash);
      return createdByRegister(tx, chain.scriptAddress, u.datum);
    }
    return false;
  });
  const shown = utxos.filter((_, i) => checks[i]);
  return { shown, hidden: utxos.length - shown.length };
}

type BfAddressTx = { tx_hash: string; block_time: number };

/** The events of the latest `count` transactions at the script address. */
export async function recentActivity(chain: Chain, count = 25): Promise<ActivityEvent[]> {
  const list = (await chain.provider.get(
    `addresses/${chain.scriptAddress}/transactions?order=desc&count=${count}`,
  )) as BfAddressTx[];
  const perTx = await mapLimit(list, 4, async (t) =>
    classify(await txUtxos(chain, t.tx_hash), t.block_time * 1000, chain.scriptAddress),
  );
  return perTx.flat();
}
