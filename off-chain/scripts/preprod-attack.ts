// Attacks on the live validator: hand-built cheating transactions, sent to the
// node WITHOUT local evaluation (fixed execution units), that the ledger must
// reject with the script's failure, around an honest cycle that confirms.
// Evidence in docs/preprod-attacks.md.
//
//   honest   0. fund       the funder (account 0 of MNEMONIC) funds the worker and the
//                          verifier (accounts 1 and 2 of the same seed, as preprod-smoke.ts)
//            1. assign     a small allowance: two destinations, deadline in ~15 minutes
//            2. register   visit V1 (ATK-001)
//   attack   c2            the worker registers ATK-002 with an altered amount in the datum   (R8)
//   honest   3. register   visit V2 (ATK-002): 3 km are left in the allowance
//   attack   a             the worker approves its own visit V1                               (A1)
//            b             the verifier approves V1 but pays itself                           (A4)
//            c1            the worker registers ATK-001 again: 12 km, 3 left                  (R4)
//            d             the funder reclaims the allowance before the deadline              (C2)
//            e             the verifier approves V1 and V2 in one tx, paying once             (G1)
//   honest   4. approve V1, 5. reject V2, 6. return (accounts 1 and 2 send the funder
//            what the run left them, keeping their balance from before), 7. after the
//            deadline: reclaim what is left
//
//   npx tsx scripts/preprod-attack.ts --plan          # read-only: balances and amounts
//   npx tsx scripts/preprod-attack.ts                 # run it (submits real transactions)
//   npx tsx scripts/preprod-attack.ts --no-reclaim    # don't wait for the deadline (step 7);
//                                                     # `just preprod-smoke --reclaim` later
//   --deadline-min <n>   the allowance's deadline, minutes from now (default 15)
//   --doc <path>         where to write the report (default ../docs/preprod-attacks.md
//                        on preprod; on a devnet, nowhere unless given)
//
// With INDEXER_URL set (a local Yaci devnet) the same run goes to the devnet:
// the faucet funds account 0 and a throwaway Settings instance is launched
// there (settings.json is not touched).
//
// How an attack is sent, and why its collateral is not at risk:
//
//   1. Pre-flight (local, nothing sent): the attack's parts are built once WITH
//      Mesh's evaluator. It must fail with EVALUATION_FAILED, a script failure.
//      If it builds, the attack would succeed: it is NOT sent, and the run
//      reports a validator bug. Any other build error: not sent either.
//   2. The same parts are built again with `evaluator: null` and fixed
//      execution units, at least FIXED_MARGIN times what the honest
//      transactions of this run were evaluated to, so a failure is the
//      script's, never the budget's. Nothing off-chain checks the rules: the
//      builders of KmProofContract are not used.
//   3. The transaction states `isValid = true` (the default). The node runs
//      phase 2 when the transaction enters its mempool; a script that fails
//      there is a ValidationTagMismatch, and the transaction is refused on
//      the spot: never in the mempool, never relayed, never in a block. The
//      collateral is only taken from a transaction IN A BLOCK with
//      `isValid = false`, which this one can never be.
//   4. Belt and braces: the transaction has a collateral return and states its
//      total collateral (Mesh's default), so even then only that total (150 %
//      of its fee) could be taken, never the whole collateral UTxO.
//   5. After the refusal: the node's answer must be a script failure
//      (PlutusFailure), not budget exhaustion and not a phase-1 error, else
//      the attack is reported INCONCLUSIVE; the collateral UTxO must still be
//      unspent, and at the end the hash must not be found on chain.
//
// Should an attack ever succeed, funds only move between the three accounts
// of the one seed.
//
// Secrets: the Demeter key and the mnemonic come from .env.local; every line
// printed or written is redacted (the key travels in the Demeter hostname).

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import {
  type Budget,
  type BuiltTx,
  guard,
  MeshWallet,
  minCoin,
  type NetworkInput,
  output,
  referenceInput,
  spend,
  stringToHex,
  TxBuildError,
  TxBuilder,
  type TxPart,
  type Utxo,
  type UTxO,
  validity,
} from "@meshsdk/core";

import { findSettingsUtxo, KmProofContract, LANGUAGE_VERSION, readDatum } from "../src/contract.js";
import {
  type AllowanceDatum,
  datumToCbor,
  type KmProofDatum,
  type KmProofRedeemer,
  redeemerToCbor,
  type VisitDatum,
} from "../src/datum.js";
import {
  type ChainProvider,
  createWalletFromEnv,
  type KmProofEnv,
  loadDeployment,
  loadEnv,
  resolveNetwork,
  waitForTx,
  waitUntil,
} from "../src/node.js";
import { chainTime, launchSettings, ProtocolSettings } from "../src/settings.js";

// --- The run's terms ------------------------------------------------------------

const ADA = 1_000_000n;
/** Lovelace per km: 0.1 tADA. */
const RATE = 100_000n;
const D1 = { name: "ATK-001", km: 12n }; // V1: approved at the end
const D2 = { name: "ATK-002", km: 15n }; // V2: rejected at the end
/** Both visits fit, and 3 km are left: too few for another ATK-001 (attack c1). */
const KM_TOTAL = 30n;
const PERIOD_BEFORE_MS = 5 * 60_000;
const DEFAULT_DEADLINE_MIN = 15;
/** The approve and reject at the end need this much time before the deadline. */
const MIN_TIME_LEFT_MS = 60_000;
/** What the funder sends; whatever is left comes back in step 6. */
const WORKER_FUNDING = 14n * ADA;
const VERIFIER_FUNDING = 8n * ADA;
/** Execution units of every attack redeemer, fixed (no evaluation). */
const FIXED_EXUNITS: Budget = { mem: 4_000_000, steps: 1_500_000_000 };
/** FIXED_EXUNITS must be at least this many times the honest maximum. */
const FIXED_MARGIN = 2;
/** How long a hand-built transaction stays valid (< the devnet's 300 s horizon). */
const WINDOW_MS = 3 * 60_000;

const EXPLORER = "https://preprod.cardanoscan.io/transaction/";

// --- Redaction and output ---------------------------------------------------------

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
const short = (hash: string) => `${hash.slice(0, 16)}…`;
const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));

/** Everything an error carries: messages, details and causes, as one text. */
function errorText(err: unknown, depth = 0): string {
  if (err === undefined || err === null || depth > 5) return "";
  if (typeof err !== "object") return String(err);
  const e = err as { message?: unknown; details?: unknown; cause?: unknown; code?: unknown };
  const parts = [
    e.code !== undefined ? `[${String(e.code)}]` : "",
    typeof e.message === "string" ? e.message : "",
    e.details !== undefined ? json(e.details) : "",
    errorText(e.cause, depth + 1),
  ];
  const text = parts.filter((p) => p !== "").join(" | ");
  return text || json(err);
}

// --- Classifying the node's answer -------------------------------------------------

/** Phase-1 failures: if one shows, the script's verdict is not what refused the tx. */
const PHASE1 = [
  "BadInputsUTxO",
  "ValueNotConservedUTxO",
  "OutsideValidityIntervalUTxO",
  "FeeTooSmallUTxO",
  "InsufficientCollateral",
  "IncorrectTotalCollateralField",
  "MissingVKeyWitnessesUTXOW",
  "MissingRequiredSigners",
  "ExUnitsTooBigUTxO",
  "PPViewHashesDontMatch",
  "MaxTxSizeUTxO",
  "BabbageOutputTooSmallUTxO",
  "OutputTooSmallUTxO",
  "WrongNetwork",
];

type Verdict = {
  /** A script failure, not the budget, and no phase-1 failure next to it. */
  scriptFailure: boolean;
  summary: string;
};

function classify(raw: string): Verdict {
  const phase2 = /PlutusFailure|ValidationTagMismatch|FailedUnexpectedly/.test(raw);
  const budget = /overspending the budget|out of budget/i.test(raw);
  const phase1 = PHASE1.filter((p) => raw.includes(p));
  const bits: string[] = [];
  if (/ValidationTagMismatch/.test(raw)) bits.push("ValidationTagMismatch (IsValid True)");
  if (/PlutusFailure/.test(raw)) bits.push("PlutusFailure");
  const hash = raw.match(/ScriptHash \\*"([0-9a-f]{56})/);
  if (hash) bits.push(`script ${hash[1]!.slice(0, 12)}…`);
  if (/terminated because of an error/.test(raw)) bits.push("“terminated because of an error” (a failed expect)");
  if (budget) bits.push("BUDGET EXHAUSTED");
  if (phase1.length > 0) bits.push(`phase-1: ${phase1.join(", ")}`);
  if (bits.length === 0) bits.push(raw.slice(0, 300));
  return { scriptFailure: phase2 && !budget && phase1.length === 0, summary: bits.join(" · ") };
}

// --- Actors -------------------------------------------------------------------------

type Actor = {
  name: string;
  wallet: MeshWallet;
  address: string;
  keyHash: string;
  contract: KmProofContract;
};

type HonestStep = { step: string; what: string; txHash: string };

type AttackResult = {
  id: string;
  attack: string;
  rule: string;
  /** SENT: refused by the node; others: never sent. */
  status: "REJECTED" | "INCONCLUSIVE" | "NOT SENT" | "ACCEPTED";
  node: string;
  txHash?: string;
  fee?: bigint;
  collateralAtStake?: bigint;
  collateralUnspent?: boolean;
  onChain?: "absent" | "PRESENT" | "unknown";
};

async function accountWallet(provider: ChainProvider, env: KmProofEnv, accountIndex: number): Promise<MeshWallet> {
  const wallet = new MeshWallet({
    networkId: env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: env.mnemonic },
    accountIndex,
  });
  await wallet.init();
  return wallet;
}

async function lovelaceAt(provider: ChainProvider, address: string): Promise<bigint> {
  const utxos = await provider.fetchAddressUTxOs(address);
  return utxos
    .flatMap((u) => u.output.amount)
    .filter((a) => a.unit === "lovelace")
    .reduce((sum, a) => sum + BigInt(a.quantity), 0n);
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

// --- Main ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const planOnly = process.argv.includes("--plan");
  const reclaimAtEnd = !process.argv.includes("--no-reclaim");
  const deadlineMin = Number(arg("--deadline-min") ?? DEFAULT_DEADLINE_MIN);
  if (!Number.isFinite(deadlineMin) || deadlineMin < 3) throw new Error("--deadline-min must be at least 3");

  const loaded = loadEnv();
  if (!loaded.ok) throw new Error(`Missing configuration: ${loaded.missing.join(", ")}`);
  const env = loaded.env;
  const devnet = env.provider.kind === "yaci";
  if (!devnet && (env.network !== "preprod" || env.provider.kind !== "blockfrost")) {
    throw new Error("Runs on preprod through Demeter (CARDANO_NETWORK=preprod), or on a devnet (INDEXER_URL).");
  }
  const docPath = arg("--doc") ?? (devnet ? undefined : "../docs/preprod-attacks.md");

  const { wallet: funderWallet, provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);
  const workerWallet = await accountWallet(provider, env, 1);
  const verifierWallet = await accountWallet(provider, env, 2);

  // --- Settings: preprod's deployment, or a throwaway one on the devnet ----------
  let settings: ProtocolSettings;
  if (devnet) {
    const funderAddress = await funderWallet.getChangeAddress();
    if ((await lovelaceAt(provider, funderAddress)) < 100n * ADA) {
      log("devnet: faucet funds account 0");
      await (provider as { addressTopup(a: string, ada: string): Promise<unknown> }).addressTopup(funderAddress, "500");
      const until = Date.now() + 120_000;
      while ((await lovelaceAt(provider, funderAddress)) < 100n * ADA && Date.now() < until) await sleep(2000);
    }
    const launch = await launchSettings({ provider, wallet: funderWallet, network, applyDelay: 0 });
    await launch.built.sign();
    await launch.built.submit();
    await waitForTx(provider, launch.built.txHash, undefined, 300_000);
    settings = new ProtocolSettings({ provider, wallet: funderWallet, network, deployment: launch.deployment });
    log("devnet: throwaway Settings instance launched", launch.built.txHash);
  } else {
    const deployment = loadDeployment();
    if (deployment === null) throw new Error("settings.json is missing: run `just settings-init`.");
    settings = new ProtocolSettings({ provider, wallet: funderWallet, network, deployment });
  }

  const actor = async (name: string, wallet: MeshWallet): Promise<Actor> => {
    const contract = new KmProofContract({ provider, network, wallet, settings: settings.ref });
    return { name, wallet, address: await wallet.getChangeAddress(), keyHash: await contract.walletKeyHash(), contract };
  };
  const funder = await actor("funder", funderWallet);
  const worker = await actor("worker", workerWallet);
  const verifier = await actor("verifier", verifierWallet);
  if (new Set([funder.keyHash, worker.keyHash, verifier.keyHash]).size !== 3) throw new Error("The three accounts must differ");

  const builder = new TxBuilder({ network, provider });
  const { params } = await builder.chain();
  const state = await settings.read();
  const balances = {
    funder: await lovelaceAt(provider, funder.address),
    worker: await lovelaceAt(provider, worker.address),
    verifier: await lovelaceAt(provider, verifier.address),
  };

  log(`network: ${devnet ? "devnet (Yaci)" : "preprod"} | kmproof address: ${funder.contract.address}`);
  log(`settings: pause_protocol = ${state.paused}`);
  log(`funder   (account 0): ${funder.address} | ${tada(balances.funder)}`);
  log(`worker   (account 1): ${worker.address} | ${tada(balances.worker)}`);
  log(`verifier (account 2): ${verifier.address} | ${tada(balances.verifier)}`);
  log(
    `terms: ${D1.name} ${D1.km} km, ${D2.name} ${D2.km} km, ${KM_TOTAL} km in all at ${tada(RATE)}/km` +
      ` = ${tada(KM_TOTAL * RATE)} + reserve; deadline in ${deadlineMin} min`,
  );
  log(`funding: worker ${tada(WORKER_FUNDING)}, verifier ${tada(VERIFIER_FUNDING)} (returned in step 6)`);
  log(`attacks: fixed exUnits per redeemer mem ${FIXED_EXUNITS.mem}, steps ${FIXED_EXUNITS.steps}`);
  log(`coinsPerUtxoSize ${params.coinsPerUtxoSize} | collateralPercent ${params.collateralPercent}`);
  if (planOnly) return;
  if (state.paused) throw new Error("The protocol is paused: unpause it first.");
  const needed = WORKER_FUNDING + VERIFIER_FUNDING + KM_TOTAL * RATE + 5n * ADA;
  if (balances.funder < needed) throw new Error(`The funder needs about ${tada(needed)}.`);

  // --- Honest transactions ----------------------------------------------------------
  const honest: HonestStep[] = [];
  const attacks: AttackResult[] = [];
  const startedAt = new Date();
  /** The largest execution units an honest transaction of this run was evaluated to. */
  const honestMax = { mem: 0n, steps: 0n };
  const noteBudget = (built: BuiltTx) => {
    for (const r of built.redeemers) {
      if (r.exUnits.mem > honestMax.mem) honestMax.mem = r.exUnits.mem;
      if (r.exUnits.steps > honestMax.steps) honestMax.steps = r.exUnits.steps;
    }
  };

  async function submitHonest(step: string, what: string, built: BuiltTx, waitAt: string): Promise<string> {
    noteBudget(built);
    await built.sign();
    try {
      await built.submit();
    } catch (err) {
      log(`✗ ${step}: refused: ${classify(redact(errorText(err))).summary}`);
      throw err;
    }
    await waitForTx(provider, built.txHash, waitAt, 300_000);
    honest.push({ step, what, txHash: built.txHash });
    log(`✓ ${step}: ${what}`);
    log(`  ${devnet ? built.txHash : EXPLORER + built.txHash}`);
    return built.txHash;
  }

  const id1 = stringToHex(D1.name);
  const id2 = stringToHex(D2.name);
  let deadline = 0n;
  let completed = false;

  try {
    // 0. Fund the worker and the verifier.
    const fund = await builder.build(
      [
        output({ address: worker.address, value: { lovelace: WORKER_FUNDING }, label: "worker" }),
        output({ address: verifier.address, value: { lovelace: VERIFIER_FUNDING }, label: "verifier" }),
      ],
      { payer: funder.wallet },
    );
    await submitHonest(
      "0. fund",
      `funder sends ${tada(WORKER_FUNDING)} to the worker and ${tada(VERIFIER_FUNDING)} to the verifier`,
      fund,
      verifier.address,
    );
    await waitForTx(provider, fund.txHash, worker.address, 300_000);

    // 1. Assign.
    const now = BigInt(await chainTime(provider));
    deadline = now + BigInt(deadlineMin * 60_000);
    const assign = await funder.contract.assignAllowance({
      worker: worker.keyHash,
      destinations: [
        { id: id1, kmRoundTrip: D1.km, verifier: verifier.keyHash },
        { id: id2, kmRoundTrip: D2.km, verifier: verifier.keyHash },
      ],
      kmTotal: KM_TOTAL,
      rate: RATE,
      start: now - BigInt(PERIOD_BEFORE_MS),
      deadline,
    });
    let allowance = labelled(assign, "allowance");
    await submitHonest(
      "1. assign",
      `funder locks ${tada(allowance.value.lovelace)} (${KM_TOTAL} km x ${tada(RATE)} + min-ADA reserve), ` +
        `deadline ${new Date(Number(deadline)).toISOString()}`,
      assign,
      funder.contract.address,
    );

    // 2. Register V1.
    const reg1 = await worker.contract.registerVisit(allowance, id1);
    const v1 = labelled(reg1, "visit");
    allowance = labelled(reg1, "allowance");
    const v1Datum = datumOf<VisitDatum>(v1);
    await submitHonest(
      "2. register V1",
      `worker registers ${D1.name} (${D1.km} km): visit holds ${tada(v1.value.lovelace)} ` +
        `(${tada(v1Datum.amount)} + ${tada(v1Datum.deposit)} deposit)`,
      reg1,
      funder.contract.address,
    );

    // The approve the attacks imitate, built (never sent) for its budget.
    noteBudget(await verifier.contract.approve(v1, { workerAddress: worker.address }));
    log(`honest maximum so far: mem ${honestMax.mem}, steps ${honestMax.steps}`);
    if (
      BigInt(FIXED_EXUNITS.mem) < honestMax.mem * BigInt(FIXED_MARGIN) ||
      BigInt(FIXED_EXUNITS.steps) < honestMax.steps * BigInt(FIXED_MARGIN)
    ) {
      throw new Error(`FIXED_EXUNITS is below ${FIXED_MARGIN}x the honest maximum: raise it`);
    }

    const attack = attackRunner({ provider, network, funder, worker, verifier, attacks, devnet });
    const settingsUtxo = await mustFindSettings(provider, settings);
    const script = { code: funder.contract.script, version: LANGUAGE_VERSION };
    const scriptSpend = (utxo: Utxo, redeemer: KmProofRedeemer, exUnits?: Budget) =>
      spend.plutus({
        utxo,
        script,
        redeemer: { data: { type: "CBOR", content: redeemerToCbor(redeemer) }, exUnits },
        datum: "inline",
        label: redeemer.kind,
      });
    const datumOut = (address: string, datum: KmProofDatum, lovelace: bigint, label: string) =>
      output({
        address,
        value: { lovelace },
        datum: { type: "inline", data: { type: "CBOR", content: datumToCbor(datum) } },
        label,
      });
    const window = async () => {
      const t = await chainTime(provider);
      return { from: t, until: Math.min(t + WINDOW_MS, Number(deadline)) };
    };

    // Attack c2: register ATK-002 with an altered amount in the visit datum.
    {
      const a = datumOf<AllowanceDatum>(allowance);
      const km = D2.km;
      const amount = km * RATE;
      const w = await window();
      await attack({
        id: "c2",
        attack: `worker registers ${D2.name} with an altered visit datum: 10x the km and the amount (${km * 10n} km, ${tada(amount * 10n)})`,
        rule: "R8 (visit datum must be derived from the allowance)",
        payer: worker,
        parts: (ex) => [
          scriptSpend(allowance, { kind: "RegisterVisit", destinationId: id2 }, ex),
          referenceInput({ utxo: settingsUtxo, label: "settings" }),
          datumOut(allowance.address, { ...a, kmAvailable: a.kmAvailable - km }, allowance.value.lovelace - amount, "allowance"),
          datumOut(
            allowance.address,
            {
              kind: "Visit",
              funder: a.funder,
              worker: a.worker,
              destinationId: id2,
              verifier: verifier.keyHash,
              km: km * 10n,
              amount: amount * 10n,
              deposit: v1Datum.deposit,
              deadline: a.deadline,
            },
            amount + v1Datum.deposit,
            "visit",
          ),
          guard.pubKey({ keyHash: worker.keyHash, label: "worker" }),
          validity(w),
        ],
      });
    }

    // 3. Register V2.
    const reg2 = await worker.contract.registerVisit(allowance, id2);
    const v2 = labelled(reg2, "visit");
    allowance = labelled(reg2, "allowance");
    const v2Datum = datumOf<VisitDatum>(v2);
    await submitHonest(
      "3. register V2",
      `worker registers ${D2.name} (${D2.km} km): visit holds ${tada(v2.value.lovelace)} ` +
        `(${tada(v2Datum.amount)} + ${tada(v2Datum.deposit)} deposit); ` +
        `${datumOf<AllowanceDatum>(allowance).kmAvailable} km left`,
      reg2,
      funder.contract.address,
    );

    // Attack a: the worker approves its own visit (no verifier signature).
    await attack({
      id: "a",
      attack: "worker approves its own visit V1 (signed by the worker, not the verifier)",
      rule: "A1 (signed by the destination's verifier)",
      payer: worker,
      parts: async (ex) => [
        scriptSpend(v1, { kind: "Approve" }, ex),
        referenceInput({ utxo: settingsUtxo, label: "settings" }),
        output({ address: worker.address, value: { lovelace: v1Datum.amount + v1Datum.deposit }, label: "worker" }),
        guard.pubKey({ keyHash: worker.keyHash, label: "worker" }),
        validity(await window()),
      ],
    });

    // Attack b: the verifier approves but pays itself.
    await attack({
      id: "b",
      attack: `verifier approves V1 but sends the ${tada(v1Datum.amount + v1Datum.deposit)} to its own address`,
      rule: "A4 (worker paid at least amount + deposit)",
      payer: verifier,
      parts: async (ex) => [
        scriptSpend(v1, { kind: "Approve" }, ex),
        referenceInput({ utxo: settingsUtxo, label: "settings" }),
        output({ address: verifier.address, value: { lovelace: v1Datum.amount + v1Datum.deposit }, label: "verifier" }),
        guard.pubKey({ keyHash: verifier.keyHash, label: "verifier" }),
        validity(await window()),
      ],
    });

    // Attack c1: more km than the allowance has left.
    {
      const a = datumOf<AllowanceDatum>(allowance);
      const km = D1.km;
      const amount = km * RATE;
      await attack({
        id: "c1",
        attack: `worker registers ${D1.name} again: ${km} km with ${a.kmAvailable} km left in the allowance`,
        rule: "R4 (km <= km_available)",
        payer: worker,
        parts: async (ex) => [
          scriptSpend(allowance, { kind: "RegisterVisit", destinationId: id1 }, ex),
          referenceInput({ utxo: settingsUtxo, label: "settings" }),
          // Everything the allowance holds stays (R7's value check holds); the
          // worker's wallet pays the visit.
          datumOut(allowance.address, { ...a, kmAvailable: a.kmAvailable - km }, allowance.value.lovelace, "allowance"),
          datumOut(
            allowance.address,
            {
              kind: "Visit",
              funder: a.funder,
              worker: a.worker,
              destinationId: id1,
              verifier: verifier.keyHash,
              km,
              amount,
              deposit: v1Datum.deposit,
              deadline: a.deadline,
            },
            amount + v1Datum.deposit,
            "visit",
          ),
          guard.pubKey({ keyHash: worker.keyHash, label: "worker" }),
          validity(await window()),
        ],
      });
    }

    // Attack d: reclaim before the deadline.
    await attack({
      id: "d",
      attack: `funder reclaims the allowance (${tada(allowance.value.lovelace)}) before its deadline`,
      rule: "C2 (lower bound > deadline)",
      payer: funder,
      parts: async (ex) => [
        scriptSpend(allowance, { kind: "Reclaim" }, ex),
        guard.pubKey({ keyHash: funder.keyHash, label: "funder" }),
        validity(await window()),
      ],
    });

    // Attack e: two visits approved in one transaction, the worker paid once.
    {
      const once = v2Datum.amount + v2Datum.deposit; // the larger of the two
      await attack({
        id: "e",
        attack:
          `verifier approves V1 and V2 in one tx, paying the worker once (${tada(once)}) ` +
          `and keeping V1's ${tada(v1.value.lovelace)} (double satisfaction)`,
        rule: "G1 (exactly one script input)",
        payer: verifier,
        parts: async (ex) => [
          scriptSpend(v1, { kind: "Approve" }, ex),
          scriptSpend(v2, { kind: "Approve" }, ex),
          referenceInput({ utxo: settingsUtxo, label: "settings" }),
          output({ address: worker.address, value: { lovelace: once }, label: "worker" }),
          guard.pubKey({ keyHash: verifier.keyHash, label: "verifier" }),
          validity(await window()),
        ],
      });
    }

    // 4-5. Approve V1, reject V2.
    if (Number(deadline) - (await chainTime(provider)) < MIN_TIME_LEFT_MS) {
      throw new Error("Too close to the deadline to approve and reject: the visits are reclaimed after it");
    }
    await submitHonest(
      "4. approve V1",
      `verifier approves V1: worker receives ${tada(v1Datum.amount + v1Datum.deposit)}`,
      await verifier.contract.approve(v1, { workerAddress: worker.address }),
      worker.address,
    );
    await submitHonest(
      "5. reject V2",
      `verifier rejects V2: funder receives ${tada(v2Datum.amount)}, worker gets the ${tada(v2Datum.deposit)} deposit back`,
      await verifier.contract.reject(v2, { funderAddress: funder.address, workerAddress: worker.address }),
      worker.address,
    );
    completed = true;
  } finally {
    // 6. Return what the run left in accounts 1 and 2, even after a failure.
    // Only what is above their balance before the run: what they held before
    // stays theirs (less this transaction's fee).
    for (const temp of [worker, verifier]) {
      try {
        const before = temp === worker ? balances.worker : balances.verifier;
        const surplus = (await lovelaceAt(provider, temp.address)) - before;
        if (surplus < ADA) {
          if (surplus > 0n) log(`6. return (${temp.name}): only ${tada(surplus)} above its balance before; left there`);
          continue;
        }
        await submitHonest(
          `6. return (${temp.name})`,
          `${temp.name} returns what the run left it (${tada(surplus)}) to the funder; ` +
            `it keeps its ${tada(before)} from before, less the fee`,
          await builder.build([output({ address: funder.address, value: { lovelace: surplus }, label: "funder" })], {
            payer: temp.wallet,
          }),
          funder.address,
        );
      } catch (err) {
        completed = false;
        log(`✗ return (${temp.name}) failed; its funds stay in its account of the seed: ${redact(errorText(err)).slice(0, 300)}`);
      }
    }
  }

  // The attack hashes, several blocks later: none may be on chain.
  for (const a of attacks) {
    if (a.txHash !== undefined) a.onChain = await txOnChain(provider, a.txHash);
  }

  // 7. After the deadline: reclaim this run's allowance (and any visit left).
  if (completed && reclaimAtEnd && deadline > 0n) {
    log(`waiting for the deadline (${new Date(Number(deadline)).toISOString()}) to reclaim the rest …`);
    await waitUntil(provider, Number(deadline) + 1000, 3_600_000);
    const mine = await funder.contract.listUtxos({ funder: funder.keyHash });
    for (const u of mine.filter((m) => m.datum.deadline === deadline)) {
      const built = await funder.contract.reclaim(u.utxo, { workerAddress: worker.address });
      await submitHonest(
        "7. reclaim",
        `after the deadline, funder reclaims the ${u.datum.kind.toLowerCase()} (${tada(u.utxo.value.lovelace)}` +
          (u.datum.kind === "Allowance" ? `, ${u.datum.kmAvailable} km unused)` : ")"),
        built,
        funder.address,
      );
    }
  }

  // --- Report ----------------------------------------------------------------------
  log("");
  log("attack | rule | result | on chain");
  for (const a of attacks) log(`${a.id} | ${a.rule} | ${a.status}: ${a.node} | ${a.onChain ?? "-"}`);
  const ok = attacks.every((a) => a.status === "REJECTED" && a.onChain === "absent" && a.collateralUnspent);
  log(ok ? "✓ every attack refused by the script, none on chain" : "✗ not every attack was cleanly refused: see above");
  if (docPath !== undefined && completed) {
    writeReport(docPath, {
      startedAt,
      devnet,
      scriptAddress: funder.contract.address,
      actors: [funder, worker, verifier],
      deadline,
      honest,
      attacks,
      honestMax,
    });
  } else if (docPath !== undefined) {
    log("run incomplete: report not written; the hashes are above");
  }
  if (!ok || !completed) process.exitCode = 1;
}

// --- Attacks ------------------------------------------------------------------------

type AttackSpec = {
  id: string;
  attack: string;
  rule: string;
  payer: Actor;
  /** The parts, with these execution units on every script redeemer (none: evaluated). */
  parts: (exUnits: Budget | undefined) => TxPart[] | Promise<TxPart[]>;
};

function attackRunner(ctx: {
  provider: ChainProvider;
  network: NetworkInput;
  funder: Actor;
  worker: Actor;
  verifier: Actor;
  attacks: AttackResult[];
  devnet: boolean;
}) {
  // Evaluates scripts: the pre-flight. Never submits.
  const evaluating = new TxBuilder({ network: ctx.network, provider: ctx.provider });
  // No evaluation: redeemers keep their fixed units, taken unchecked.
  const blind = new TxBuilder({ network: ctx.network, provider: ctx.provider, evaluator: null });

  return async (spec: AttackSpec): Promise<void> => {
    const result: AttackResult = { id: spec.id, attack: spec.attack, rule: spec.rule, status: "NOT SENT", node: "" };
    ctx.attacks.push(result);
    log("");
    log(`attack ${spec.id}: ${spec.attack} — expected: ${spec.rule}`);

    // 1. Pre-flight: it must fail as a script failure, locally.
    try {
      await evaluating.build(await spec.parts(undefined), { payer: spec.payer.wallet });
      result.status = "NOT SENT";
      result.node = "pre-flight: the local evaluation ACCEPTED it (validator bug?); not sent";
      log(`  ✗ ${result.node}`);
      return;
    } catch (err) {
      if (!TxBuildError.is(err, "EVALUATION_FAILED")) {
        result.node = `pre-flight failed before evaluation: ${redact(errorText(err)).slice(0, 200)}; not sent`;
        log(`  ✗ ${result.node}`);
        return;
      }
      log(`  pre-flight: local evaluation fails (${err.details.failures.length} script failure(s)): ok to send`);
    }

    // 2. The transaction actually sent: no evaluation, fixed units.
    let built: BuiltTx;
    try {
      built = await blind.build(await spec.parts(FIXED_EXUNITS), { payer: spec.payer.wallet });
    } catch (err) {
      result.node = `build failed: ${redact(errorText(err)).slice(0, 200)}; not sent`;
      log(`  ✗ ${result.node}`);
      return;
    }
    result.txHash = built.txHash;
    result.fee = built.fee;
    result.collateralAtStake = built.collateral?.total;
    const collateralRefs = (built.collateral?.inputs ?? []).map((u) => `${u.txHash}#${u.outputIndex}`);
    log(
      `  tx ${built.txHash}: fee ${tada(built.fee)}, collateral at stake ${tada(built.collateral?.total ?? 0n)} ` +
        `(return ${built.collateral?.return ? "yes" : "NO"}), exUnits fixed at ${json(built.exUnits)}`,
    );
    if (built.collateral?.return === undefined) {
      result.node = "no collateral return: not sent";
      log(`  ✗ ${result.node}`);
      return;
    }

    // 3. Send it; the node must refuse it.
    await built.sign();
    try {
      await built.submit();
      result.status = "ACCEPTED";
      result.node = "THE NODE ACCEPTED IT";
      log(`  ✗✗ ${result.node}: ${built.txHash}`);
      return;
    } catch (err) {
      const raw = redact(errorText(err));
      const verdict = classify(raw);
      result.status = verdict.scriptFailure ? "REJECTED" : "INCONCLUSIVE";
      result.node = verdict.summary;
      log(`  ${verdict.scriptFailure ? "✓" : "?"} node: ${verdict.summary}`);
      if (!verdict.scriptFailure) log(`  raw: ${raw.slice(0, 600)}`);
    }

    // 4. The collateral is still there.
    const held = await ctx.provider.fetchAddressUTxOs(spec.payer.address);
    const unspent = new Set(held.map((u) => `${u.input.txHash}#${u.input.outputIndex}`));
    result.collateralUnspent = collateralRefs.every((r) => unspent.has(r));
    log(`  collateral ${collateralRefs.join(", ")}: ${result.collateralUnspent ? "unspent" : "NOT FOUND"}`);
    result.onChain = await txOnChain(ctx.provider, built.txHash);
    log(`  tx on chain: ${result.onChain}`);
  };
}

// --- Chain helpers --------------------------------------------------------------------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Whether the indexer knows the transaction: a 404 means absent. */
async function txOnChain(provider: ChainProvider, txHash: string): Promise<"absent" | "PRESENT" | "unknown"> {
  try {
    const tx = await provider.get(`txs/${txHash}`);
    return tx && typeof tx === "object" && "hash" in tx ? "PRESENT" : "unknown";
  } catch (err) {
    return /404|not.?found/i.test(errorText(err)) ? "absent" : "unknown";
  }
}

async function mustFindSettings(provider: ChainProvider, settings: ProtocolSettings): Promise<UTxO> {
  const utxo = await findSettingsUtxo(provider, settings.ref);
  if (utxo === undefined) throw new Error("Settings UTxO not found");
  return utxo;
}

function labelled(built: BuiltTx, label: string): Utxo {
  const out = built.outputs.find((o) => o.label === label);
  if (out === undefined) throw new Error(`no output labelled ${label}`);
  return out;
}

function datumOf<D extends KmProofDatum>(utxo: Utxo): D {
  const datum = readDatum(utxo);
  if (datum === undefined) throw new Error(`${utxo.txHash}#${utxo.outputIndex} has no kmproof datum`);
  return datum as D;
}

// --- The report -----------------------------------------------------------------------

function writeReport(
  path: string,
  r: {
    startedAt: Date;
    devnet: boolean;
    scriptAddress: string;
    actors: Actor[];
    deadline: bigint;
    honest: HonestStep[];
    attacks: AttackResult[];
    honestMax: { mem: bigint; steps: bigint };
  },
): void {
  const link = (hash: string) => (r.devnet ? `\`${short(hash)}\`` : `[\`${short(hash)}\`](${EXPLORER}${hash})`);
  const attackRows = r.attacks
    .map((a) => {
      const result =
        a.status === "REJECTED"
          ? `**Rejected by the node**: ${a.node}`
          : `**${a.status}**: ${a.node}`;
      const onChain =
        a.txHash === undefined
          ? "not sent"
          : `\`${short(a.txHash)}\`: ${a.onChain === "absent" ? "not found on chain (404)" : a.onChain}; ` +
            `collateral at stake ${tada(a.collateralAtStake ?? 0n)}, ${a.collateralUnspent ? "unspent" : "NOT FOUND"}`;
      return `| ${a.id} | ${a.attack} | ${a.rule} | ${result} | ${onChain} |`;
    })
    .join("\n");
  const honestRows = r.honest.map((s) => `| ${s.step} | ${s.what} | ${link(s.txHash)} |`).join("\n");
  const [funder, worker, verifier] = r.actors;
  const text = `# KmProof attacks on ${r.devnet ? "a local devnet" : "preprod"}

Cheating transactions built by hand, skipping every check of the app and of
\`KmProofContract\`, and sent to the node without local evaluation: each one was
refused by the \`kmproof\` validator and never reached a block. Around them, an
honest cycle that did. Run with \`just -f off-chain/Justfile preprod-attack\`
(\`off-chain/scripts/preprod-attack.ts\`).

- **Date:** ${r.startedAt.toISOString()}
- **kmproof script address:** \`${r.scriptAddress}\`
- **Funder** (account 0): \`${funder!.address}\`
- **Worker** (account 1): \`${worker!.address}\`
- **Verifier** (account 2): \`${verifier!.address}\`
- **Terms:** ${D1.name} (${D1.km} km) and ${D2.name} (${D2.km} km), ${KM_TOTAL} km in all at 0.1 tADA per
  km; deadline ${new Date(Number(r.deadline)).toISOString()}.

## Attacks

| # | Attack | Rule that stops it | Node's answer | Transaction |
|---|---|---|---|---|
${attackRows}

How each attack was sent:

- **No local evaluation.** Built with Mesh's \`TxBuilder\` and \`evaluator: null\`;
  every script redeemer carries fixed execution units (mem ${FIXED_EXUNITS.mem},
  steps ${FIXED_EXUNITS.steps}), at least ${FIXED_MARGIN}x what the honest transactions of this run
  were evaluated to (mem ${r.honestMax.mem}, steps ${r.honestMax.steps}): the script failed on a
  rule, not on its budget. The node's answer is a phase-2 failure
  (\`ValidationTagMismatch (IsValid True)\`, \`PlutusFailure\`): no phase-1 error, so
  everything but the script's verdict was valid.
- **Which rule.** The validator is compiled without traces, so the node does
  not name the failing \`expect\`. Each attack changes one thing in a transaction
  the validator otherwise accepts (the honest steps below are those
  transactions), so the rule is the one that thing breaks.
- **Collateral never at risk.** A transaction that states \`isValid = true\` and
  fails a script is refused when it enters the node's mempool: it is never
  relayed and never in a block, and collateral is only taken from a
  transaction in a block marked \`isValid = false\`. Each attack also had a
  collateral return, so at most its total collateral (150 % of its fee) could
  ever have been taken; its collateral UTxO was checked unspent right after the
  refusal.
- **Before sending**, the same transaction was evaluated locally (pre-flight)
  and had to fail as a script failure; one that passed would not have been sent.

## Honest transactions (confirmed)

| Step | What happened | Transaction |
|---|---|---|
${honestRows}
`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, redact(text));
  log(`wrote ${path}`);
}

main().catch((err) => {
  log("error:", redact(errorText(err)).slice(0, 1000));
  process.exitCode = 1;
});
