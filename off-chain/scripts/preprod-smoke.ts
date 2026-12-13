// A real KmProof cycle on preprod, as public evidence (docs/preprod-run.md):
//
//   0. fund     the funder (account 0 of your MNEMONIC) funds the worker and
//               the verifier: accounts 1 and 2 of the same seed
//   1. assign   the funder locks a small allowance with two destinations
//   2. cycle A  the worker registers a visit to destination 1; the verifier approves it
//   3. cycle B  the worker registers a visit to destination 2; the verifier rejects it
//   4. return   worker and verifier send everything they hold back to the funder
//
//   npx tsx scripts/preprod-smoke.ts --plan     # read-only: print the amounts, build nothing
//   npx tsx scripts/preprod-smoke.ts            # run it (submits real transactions)
//   npx tsx scripts/preprod-smoke.ts --reclaim  # after the deadline: reclaim the funder's
//                                               # expired allowances and visits, and append
//                                               # them to docs/preprod-run.md
//
// Secrets: the Demeter key and the mnemonic come from .env.local (see
// README.md, "Secrets"). Worker and verifier are accounts 1 and 2 of that
// mnemonic (CIP-1852 m/1852'/1815'/1' and /2'): three distinct keys, as the
// protocol needs, but no new secret is created or stored, and whatever they
// hold can always be recovered from the same seed (a wallet like Lace can add
// those accounts). An earlier version used in-memory throwaway wallets; when
// one could not return its funds, they were lost with the process.
//
// Every error message is redacted before it is printed: the key travels in the
// Demeter hostname. If a run fails midway, step 4 still runs (in `finally`)
// and returns what accounts 1 and 2 hold; a visit left pending stays locked
// until the allowance's deadline and `--reclaim` recovers it then.

import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import {
  type BuiltTx,
  MeshWallet,
  minCoin,
  output,
  stringToHex,
  TxBuilder,
} from "@meshsdk/core";

import { KmProofContract } from "../src/contract.js";
import { datumToCbor, type VisitDatum } from "../src/datum.js";
import {
  type ChainProvider,
  createWalletFromEnv,
  loadDeployment,
  loadEnv,
  resolveNetwork,
  waitForTx,
} from "../src/node.js";
import { chainTime, ProtocolSettings } from "../src/settings.js";

// --- The run's terms ------------------------------------------------------------

const ADA = 1_000_000n;
/** Lovelace per km: 0.1 tADA. */
const RATE = 100_000n;
const DESTINATIONS = [
  { name: "PRE-001", km: 12n }, // cycle A: approved, 1.2 tADA
  { name: "PRE-002", km: 15n }, // cycle B: rejected, 1.5 tADA
] as const;
/** Exactly the two visits: nothing but the min-ADA reserve is left afterwards. */
const KM_TOTAL = DESTINATIONS[0].km + DESTINATIONS[1].km;
/** The allowance's period: from 5 minutes ago to 2 hours from now. */
const PERIOD_BEFORE_MS = 5 * 60_000;
const DEADLINE_IN_MS = 2 * 60 * 60_000;
/** What the worker and the verifier receive (everything left is returned). */
const WORKER_FUNDING = 6n * ADA;
const VERIFIER_FUNDING = 5n * ADA;
/**
 * What a script transaction needs from its payer beyond its outputs: Mesh
 * selects inputs against an upper bound of the fee taken before the scripts
 * are evaluated (2.07 tADA on preprod, December 2026), plus a change output
 * (~0.97 tADA). Rounded up; the first run funded too little and failed.
 */
const SCRIPT_TX_RESERVE = 3n * ADA + ADA / 2n;
/** The run whose allowance is still at the script (see the doc's note). */
const FAILED_RUN_ASSIGN_TX = "0a611d3d62cb607fe1b7974590c682382c4d8eedfe2db2804aa0238bee991efe";

const DOC_PATH = "../docs/preprod-run.md";
const EXPLORER = "https://preprod.cardanoscan.io/transaction/";

// --- Redaction ----------------------------------------------------------------

/**
 * Remove the Demeter URL (the key is its hostname), the key, and the mnemonic:
 * whole, or any run of three or more of its words. Single words are left
 * alone: replacing them inside ordinary text mangles it and shows which
 * words the seed holds.
 */
function redact(text: string): string {
  let out = text.replace(/https?:\/\/[^\s"'\\]*demeter\.run[^\s"'\\]*/g, "<demeter-url>");
  const key = (process.env.DEMETER_API_KEY ?? "").trim();
  if (key !== "") out = out.split(key).join("<redacted>");
  const words = (process.env.MNEMONIC ?? "").trim().split(/\s+/).filter((w) => w !== "");
  if (words.length > 0) {
    const word = `(?:${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`;
    out = out.replace(new RegExp(`\\b${word}(?:\\s+${word}){2,}\\b`, "gi"), "<redacted>");
  }
  return out;
}

const log = (...parts: unknown[]) => console.log(redact(parts.map(String).join(" ")));
const tada = (lovelace: bigint) => `${(Number(lovelace) / 1e6).toFixed(6)} tADA`;

// --- Wallets and transactions ---------------------------------------------------

type Actor = { name: string; wallet: MeshWallet; address: string; contract: KmProofContract };
type Step = { step: string; what: string; txHash: string };

/** Account `accountIndex` of the seed `words`, on the shared provider. */
async function accountWallet(
  provider: ChainProvider,
  words: string[],
  accountIndex: number,
): Promise<MeshWallet> {
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
    accountIndex,
  });
  await wallet.init();
  return wallet;
}

/** Why a submit failed, from the error's details, as JSON (redacted by `log`). */
function failureDetails(err: unknown): string {
  const e = err as { details?: unknown; cause?: { message?: string; details?: unknown } };
  const detail = e?.details ?? e?.cause?.details ?? e?.cause?.message;
  if (detail === undefined) return "";
  return JSON.stringify(detail, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
}

async function lovelaceAt(provider: ChainProvider, address: string): Promise<bigint> {
  const utxos = await provider.fetchAddressUTxOs(address);
  return utxos
    .flatMap((u) => u.output.amount)
    .filter((a) => a.unit === "lovelace")
    .reduce((sum, a) => sum + BigInt(a.quantity), 0n);
}

async function main(): Promise<void> {
  const planOnly = process.argv.includes("--plan");

  const env = loadEnv();
  if (!env.ok) throw new Error(`Missing configuration: ${env.missing.join(", ")}`);
  if (env.env.network !== "preprod" || env.env.provider.kind !== "blockfrost") {
    throw new Error(
      "This smoke test runs on preprod through Demeter only: set CARDANO_NETWORK=preprod " +
        "and leave INDEXER_URL blank in ../.env.",
    );
  }
  const deployment = loadDeployment();
  if (deployment === null) throw new Error("settings.json is missing: run `just settings-init`.");

  const { wallet: funderWallet, provider } = await createWalletFromEnv(env.env);
  const network = await resolveNetwork(env.env, provider);
  const settings = new ProtocolSettings({ provider, wallet: funderWallet, network, deployment });
  const builder = new TxBuilder({ network, provider });

  const actor = async (name: string, wallet: MeshWallet): Promise<Actor> => ({
    name,
    wallet,
    address: await wallet.getChangeAddress(),
    contract: new KmProofContract({ provider, network, wallet, settings: settings.ref }),
  });
  const funder = await actor("funder", funderWallet);
  const funderKey = await funder.contract.walletKeyHash();

  const destinations = DESTINATIONS.map((d) => ({ ...d, id: stringToHex(d.name), amount: d.km * RATE }));

  // --- The plan: every amount from the live protocol parameters ---------------
  const { params } = await builder.chain();
  const visitDeposit = minCoin(
    output({
      address: funder.contract.address,
      value: {},
      datum: {
        type: "inline",
        data: {
          type: "CBOR",
          content: datumToCbor({
            kind: "Visit",
            funder: funderKey,
            worker: funderKey,
            destinationId: destinations[1].id,
            verifier: funderKey,
            km: destinations[1].km,
            amount: destinations[1].amount,
            deposit: 0xffff_ffffn,
            deadline: 0xffff_ffff_ffffn,
          } satisfies VisitDatum),
        },
      },
    }),
    params,
  );
  const funderBalance = await lovelaceAt(provider, funder.address);
  const state = await settings.read();

  log("network: preprod | kmproof address:", funder.contract.address);
  log("funder:", funder.address, "| balance:", tada(funderBalance));
  log("settings: pause_protocol =", state.paused);
  log("coinsPerUtxoSize:", params.coinsPerUtxoSize, "| visit deposit (min-ADA):", tada(visitDeposit));
  log(
    "plan: fund worker", tada(WORKER_FUNDING), "+ verifier", tada(VERIFIER_FUNDING),
    "| allowance", KM_TOTAL.toString(), "km x", tada(RATE), "=", tada(KM_TOTAL * RATE), "+ reserve",
    "| A:", destinations[0].name, tada(destinations[0].amount),
    "| B:", destinations[1].name, tada(destinations[1].amount),
  );
  // Refuse before sending anything if a payer could not cover its script
  // transactions: the worker pays two deposits, one at a time.
  const workerNeeds = visitDeposit + SCRIPT_TX_RESERVE;
  if (WORKER_FUNDING < workerNeeds || VERIFIER_FUNDING < SCRIPT_TX_RESERVE) {
    throw new Error(
      `Funding too low: the worker needs ${tada(workerNeeds)} and the verifier ` +
        `${tada(SCRIPT_TX_RESERVE)} to build their transactions.`,
    );
  }
  log("checks: worker needs", tada(workerNeeds), "| verifier needs", tada(SCRIPT_TX_RESERVE), "| ok");
  if (planOnly) return;
  if (process.argv.includes("--reclaim")) return reclaimExpired(funder, funderKey, provider);
  if (state.paused) throw new Error("The protocol is paused: unpause it first.");
  const needed = WORKER_FUNDING + VERIFIER_FUNDING + KM_TOTAL * RATE + 5n * ADA;
  if (funderBalance < needed) throw new Error(`The funder needs about ${tada(needed)}.`);

  // --- The run -----------------------------------------------------------------
  const steps: Step[] = [];
  const startedAt = new Date();
  let completed = false;

  /** Sign with the builder's wallet, submit, and wait until `address` sees it. */
  async function submit(step: string, what: string, built: BuiltTx, address: string): Promise<string> {
    await built.sign();
    try {
      await built.submit();
    } catch (err) {
      log(`✗ ${step}: submit refused:`, failureDetails(err) || (err instanceof Error ? err.message : err));
      throw err;
    }
    await waitForTx(provider, built.txHash, address, 300_000);
    steps.push({ step, what, txHash: built.txHash });
    log(`✓ ${step}: ${what}`);
    log(`  ${EXPLORER}${built.txHash}`);
    return built.txHash;
  }

  const worker = await actor("worker", await accountWallet(provider, env.env.mnemonic, 1));
  const verifier = await actor("verifier", await accountWallet(provider, env.env.mnemonic, 2));
  log("worker (account 1):", worker.address);
  log("verifier (account 2):", verifier.address);
  const workerKey = await worker.contract.walletKeyHash();
  const verifierKey = await verifier.contract.walletKeyHash();

  try {
    // 0. Fund the worker and the verifier: fees, collateral and the worker's deposits.
    await submit(
      "0. fund",
      `funder sends ${tada(WORKER_FUNDING)} to the worker and ${tada(VERIFIER_FUNDING)} to the verifier`,
      await builder.build(
        [
          output({ address: worker.address, value: { lovelace: WORKER_FUNDING }, label: "worker" }),
          output({ address: verifier.address, value: { lovelace: VERIFIER_FUNDING }, label: "verifier" }),
        ],
        { payer: funder.wallet },
      ),
      verifier.address,
    );
    await waitForTx(provider, steps[steps.length - 1]!.txHash, worker.address, 300_000);

    // 1. Assign the allowance.
    const now = BigInt(await chainTime(provider));
    const assign = await funder.contract.assignAllowance({
      worker: workerKey,
      destinations: destinations.map((d) => ({ id: d.id, kmRoundTrip: d.km, verifier: verifierKey })),
      kmTotal: KM_TOTAL,
      rate: RATE,
      start: now - BigInt(PERIOD_BEFORE_MS),
      deadline: now + BigInt(DEADLINE_IN_MS),
    });
    const locked = assign.outputs.find((o) => o.label === "allowance")!;
    await submit(
      "1. assign allowance",
      `funder locks ${tada(locked.value.lovelace)} (${KM_TOTAL} km x ${tada(RATE)} + min-ADA reserve)`,
      assign,
      funder.contract.address,
    );
    let allowance = locked;

    // 2-3. Cycle A (approve), then cycle B (reject).
    for (const [i, d] of destinations.entries()) {
      const cycle = i === 0 ? "A" : "B";
      const register = await worker.contract.registerVisit(allowance, d.id);
      const visit = register.outputs.find((o) => o.label === "visit")!;
      allowance = register.outputs.find((o) => o.label === "allowance")!;
      await submit(
        `${2 + i}a. cycle ${cycle}: register visit`,
        `worker registers ${d.name} (${d.km} km): visit holds ${tada(visit.value.lovelace)} ` +
          `(${tada(d.amount)} + ${tada(visit.value.lovelace - d.amount)} deposit)`,
        register,
        funder.contract.address,
      );
      if (cycle === "A") {
        await submit(
          `${2 + i}b. cycle ${cycle}: approve`,
          `verifier approves: worker receives ${tada(visit.value.lovelace)}`,
          await verifier.contract.approve(visit, { workerAddress: worker.address }),
          worker.address,
        );
      } else {
        await submit(
          `${2 + i}b. cycle ${cycle}: reject`,
          `verifier rejects: funder receives ${tada(d.amount)}, worker gets the ` +
            `${tada(visit.value.lovelace - d.amount)} deposit back`,
          await verifier.contract.reject(visit, {
            funderAddress: funder.address,
            workerAddress: worker.address,
          }),
          worker.address,
        );
      }
    }
    completed = true;
  } finally {
    // 4. Return everything accounts 1 and 2 hold, even after a failure.
    for (const temp of [worker, verifier]) {
      try {
        const held = await lovelaceAt(provider, temp.address);
        if (held === 0n) continue;
        await submit(
          `4. return (${temp.name})`,
          `${temp.name} returns everything it holds (${tada(held)} minus the fee) to the funder`,
          await builder.build([], { payer: temp.wallet, sendAllTo: funder.address }),
          funder.address,
        );
      } catch (err) {
        completed = false;
        log(
          `✗ return (${temp.name}) failed (its funds stay in account ${temp.name === "worker" ? 1 : 2} of the seed):`,
          failureDetails(err) || (err instanceof Error ? err.message : err),
        );
      }
    }
    // The doc records complete runs only; a partial run leaves it as it was.
    if (completed) writeDoc(startedAt, funder.contract.address, funder.address, steps);
    else log("run incomplete: docs/preprod-run.md left unchanged; the hashes are above");
  }
}

/**
 * Reclaim every allowance and visit of this funder whose deadline has passed,
 * one transaction each (G1: one script input per transaction). A visit's
 * deposit goes to its worker's key (the enterprise address: the worker's
 * wallet is gone, but the key is in the datum). Appends a section to the doc.
 */
async function reclaimExpired(funder: Actor, funderKey: string, provider: ChainProvider): Promise<void> {
  const now = await chainTime(provider);
  const mine = await funder.contract.listUtxos({ funder: funderKey });
  const expired = mine.filter((u) => Number(u.datum.deadline) < now);
  log(`funder UTxOs at the script: ${mine.length} | past their deadline: ${expired.length}`);
  for (const u of mine.filter((m) => !expired.includes(m))) {
    log(`  not yet: ${u.datum.kind} ${u.utxo.txHash}#${u.utxo.outputIndex}, deadline ${new Date(Number(u.datum.deadline)).toISOString()}`);
  }
  if (expired.length === 0) return;

  const steps: Step[] = [];
  const startedAt = new Date();
  for (const u of expired) {
    const held = u.utxo.value.lovelace;
    const what =
      u.datum.kind === "Allowance"
        ? `funder reclaims an allowance (${tada(held)}, ${u.datum.kmAvailable} km unused)`
        : `funder reclaims a visit (${tada(held)}): ${tada(u.datum.deposit)} deposit to the worker`;
    try {
      const built = await funder.contract.reclaim(u.utxo);
      await built.sign();
      await built.submit();
      await waitForTx(provider, built.txHash, funder.address, 300_000);
      steps.push({ step: "5. reclaim", what, txHash: built.txHash });
      log(`✓ reclaim: ${what}`);
      log(`  ${EXPLORER}${built.txHash}`);
    } catch (err) {
      log(`✗ reclaim ${u.utxo.txHash}#${u.utxo.outputIndex} failed:`, err instanceof Error ? err.message : err);
    }
  }
  if (steps.length === 0) return;
  const section = `
## Reclaim after the deadline

- **Date:** ${startedAt.toISOString()} (\`just -f off-chain/Justfile preprod-smoke --reclaim\`)

| Step | What happened | Transaction |
|---|---|---|
${tableRows(steps)}
`;
  if (existsSync(DOC_PATH)) appendFileSync(DOC_PATH, section);
  else writeFileSync(DOC_PATH, `# KmProof on preprod\n${section}`);
  log(`appended to ${DOC_PATH}`);
}

function tableRows(steps: Step[]): string {
  return steps
    .map((s) => `| ${s.step} | ${s.what} | [\`${s.txHash.slice(0, 16)}…\`](${EXPLORER}${s.txHash}) |`)
    .join("\n");
}

/** Write docs/preprod-run.md: public data only (addresses and tx hashes). */
function writeDoc(date: Date, scriptAddress: string, funderAddress: string, steps: Step[]): void {
  const rows = tableRows(steps);
  const text = `# KmProof on preprod

A real KmProof cycle on the Cardano **preprod** testnet, run with
\`just -f off-chain/Justfile preprod-smoke\` (\`off-chain/scripts/preprod-smoke.ts\`).

- **Date:** ${date.toISOString()}
- **kmproof script address:** [\`${scriptAddress}\`](https://preprod.cardanoscan.io/address/${scriptAddress})
- **Funder:** \`${funderAddress}\`
- **Worker and verifier:** accounts 1 and 2 of the funder's seed (three distinct
  keys), funded for this run and emptied back to the funder at the end (step 4).
- **Terms:** two destinations, PRE-001 (12 km) and PRE-002 (15 km), at 0.1 tADA
  per km; deadline 2 hours after the run.

| Step | What happened | Transaction |
|---|---|---|
${rows}

The allowance keeps its min-ADA reserve at the script address until its
deadline, when the funder reclaims it with
\`just -f off-chain/Justfile preprod-smoke --reclaim\` (appended below).

**Note: an earlier, failed run.** A first attempt funded the worker too little
for its first script transaction and stopped after assigning its allowance:
[\`${FAILED_RUN_ASSIGN_TX.slice(0, 16)}…\`](${EXPLORER}${FAILED_RUN_ASSIGN_TX})
(4.359350 tADA). That allowance stays at the script address until its deadline
and is recovered by the same \`--reclaim\`.
`;
  mkdirSync(dirname(DOC_PATH), { recursive: true });
  writeFileSync(DOC_PATH, text);
  log(`wrote ${DOC_PATH}`);
}

main().catch((err) => {
  log("error:", err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
