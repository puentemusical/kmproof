// The browser's view of the chain: a Blockfrost provider whose base URL is this
// app's /api/chain proxy (the provider key stays on the server), and the
// KmProof contract from kmproof-off-chain, bound to the deployed Settings.

import { BlockfrostProvider, TxBuilder, type TxWallet, type Utxo } from "@meshsdk/core";
import {
  decodeSettings,
  findSettingsUtxo,
  KmProofContract,
  type SettingsDeployment,
  type SettingsRef,
  type SettingsState,
  settingsRefFor,
} from "kmproof-off-chain";

export const NETWORK = "preprod" as const;
export const NETWORK_ID = 0;
export const EXPLORER_TX = "https://preprod.cardanoscan.io/transaction/";
export const EXPLORER_ADDRESS = "https://preprod.cardanoscan.io/address/";

export type Chain = {
  provider: BlockfrostProvider;
  settings: SettingsRef;
  /** A contract for reading only: building with it throws. */
  reader: KmProofContract;
  scriptAddress: string;
};

/** A wallet for read-only use: any call into it is a bug. */
const NO_WALLET = new Proxy(
  {},
  {
    get() {
      throw new Error("No wallet connected");
    },
  },
) as TxWallet;

export function connectChain(deployment: SettingsDeployment): Chain {
  const provider = new BlockfrostProvider("/api/chain");
  const settings = settingsRefFor(deployment, NETWORK_ID);
  const reader = new KmProofContract({ provider, network: NETWORK, wallet: NO_WALLET, settings });
  return { provider, settings, reader, scriptAddress: reader.address };
}

/** A contract whose transactions the connected wallet pays for and signs. */
export function contractFor(chain: Chain, wallet: TxWallet): KmProofContract {
  return new KmProofContract({
    provider: chain.provider,
    network: NETWORK,
    wallet,
    settings: chain.settings,
  });
}

/** The Settings value, or null when its UTxO is not found. */
export async function readSettings(chain: Chain): Promise<SettingsState | null> {
  const utxo = await findSettingsUtxo(chain.provider, chain.settings);
  if (!utxo?.output.plutusData) return null;
  return decodeSettings(utxo.output.plutusData).state;
}

/** A wallet's change address in bech32, as the transaction builder reads it. */
export async function walletAddress(chain: Chain, wallet: TxWallet): Promise<string> {
  const builder = new TxBuilder({ network: NETWORK, provider: chain.provider });
  return (await builder.readPayer(wallet)).changeAddress;
}

/** A wallet's UTxOs, as the transaction builder reads them. */
export async function walletUtxos(chain: Chain, wallet: TxWallet): Promise<readonly Utxo[]> {
  const builder = new TxBuilder({ network: NETWORK, provider: chain.provider });
  return (await builder.readPayer(wallet)).utxos;
}

/** The chain's time: its latest block's, POSIX ms. */
export async function chainNow(chain: Chain): Promise<number> {
  const block = (await chain.provider.get("blocks/latest")) as { time: number };
  return Number(block.time) * 1000;
}

/** Wait until the provider sees `txHash` (it is in a block). */
export async function waitForTx(chain: Chain, txHash: string, timeoutMs = 300_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      await chain.provider.get(`txs/${txHash}`);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 5_000));
    }
  }
  throw new Error(`Transaction ${txHash} not seen on chain after ${timeoutMs / 1000} s`);
}
