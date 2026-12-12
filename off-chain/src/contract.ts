import {
  applyParamsToScript,
  type BuiltTx,
  collateral,
  deserializeAddress,
  guard,
  type IFetcher,
  type ISubmitter,
  minCoin,
  type NetworkInput,
  output,
  type OutputPart,
  type Protocol,
  pubKeyAddress,
  referenceInput,
  resolveScriptHash,
  serializeAddressObj,
  spend,
  toUtxo,
  TxBuildError,
  TxBuilder,
  type TxPart,
  type TxWallet,
  type Utxo,
  type UtxoInput,
  type UTxO,
  validity,
} from "@meshsdk/core";

import { bundledBlueprint } from "./blueprint.generated.js";
import {
  type AllowanceDatum,
  datumFromCbor,
  datumToCbor,
  type Destination,
  type KmProofDatum,
  redeemerToCbor,
  type VisitDatum,
} from "./datum.js";

// Off-chain bindings for the `kmproof` spending validator: verifiable
// field-work reimbursements (spec/kmproof.md). A funder locks an Allowance for
// a worker; the worker registers visits, each split off as a Visit UTxO; the
// destination's verifier approves (the worker is paid) or rejects (the amount
// returns to the funder); after the deadline the funder reclaims what is left.
//
// Every builder below returns a built, UNSIGNED transaction (`BuiltTx`): call
// `await built.sign()` (the wallet signs) and `await built.submit()`, or hand
// `built.tx` to your own signer. Builders check the spec's rules before
// building, so a mistake fails here with a message rather than as a script
// error. The validator is the authority: these checks only fail early.
//
// No Node-only dependencies (no `fs`): safe in a browser frontend as well as a
// backend. The blueprint is bundled at build time from ../blueprint/plutus.json
// (scripts/bundle-blueprint.mjs).

/** Plutus language version the on-chain validators are compiled to. */
export const LANGUAGE_VERSION = "V3" as const;

/**
 * Shape of the CIP-57 blueprint produced by the on-chain `aiken build`. Only
 * the fields this library reads are named; the index signatures tolerate the
 * many other fields a real plutus.json carries (preamble, redeemer, datum, …).
 */
export type Blueprint = {
  validators: { title: string; compiledCode: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

/**
 * The Settings instance that can pause the protocol: the settings NFT (policy
 * id + hex token name) and the address of the UTxO holding it. See
 * `settingsRefFor` in ./settings.ts.
 */
export type SettingsRef = {
  policyId: string;
  tokenName: string;
  address: string;
};

// Aiken prefixes validator titles with their module name, e.g.
// "kmproof.kmproof.spend". We match on the "<validator>.<purpose>" suffix so
// the lookup is independent of the module (file) name.
export function findValidator(blueprint: Blueprint, suffix: string): string {
  const validator = blueprint.validators.find(
    (v) => v.title === suffix || v.title.endsWith(`.${suffix}`),
  );
  if (!validator) {
    const known = blueprint.validators.map((v) => v.title).join(", ");
    throw new Error(
      `Validator "${suffix}" not found in blueprint. Available: ${known}`,
    );
  }
  return validator.compiledCode;
}

/** The blueprint inlined at build time, or null if none was bundled. */
export { bundledBlueprint };

/** Whether a blueprint was bundled into this build. */
export function hasBundledBlueprint(): boolean {
  return bundledBlueprint !== null;
}

/** The blueprint title suffix of the `kmproof` spending validator. */
export const KMPROOF_VALIDATOR = "kmproof.spend";

/**
 * The compiled (unparameterised) `kmproof` validator bundled at build time.
 * Throws if none was bundled: build the on-chain component, then the
 * off-chain `just build`.
 */
export function getBundledKmProofValidator(): string {
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Build the on-chain component " +
        "(its `just build` writes ../blueprint/plutus.json), then run the " +
        "off-chain `just build`.",
    );
  }
  return findValidator(bundledBlueprint, KMPROOF_VALIDATOR);
}

/**
 * Where the contracts read the chain and send transactions. Every Mesh
 * provider (BlockfrostProvider, YaciProvider, ...) is both. Give a MeshWallet
 * the same provider object: its UTxO reads are cached for 10 s, and a submit
 * clears that cache.
 */
export type KmProofProvider = IFetcher & ISubmitter;

/** The UTxO holding the settings NFT, or undefined if it isn't on chain. */
export async function findSettingsUtxo(
  fetcher: IFetcher,
  settings: SettingsRef,
): Promise<UTxO | undefined> {
  const utxos = await fetcher.fetchAddressUTxOs(
    settings.address,
    settings.policyId + settings.tokenName,
  );
  return utxos.find((u) => u.output.plutusData !== undefined);
}

// --- Pure rules (no chain access) ---------------------------------------------

/**
 * How long a transaction stays valid. The spec asks for short ranges; it must
 * still outlast block production (about 20 s on public networks) plus
 * submission. It must also stay inside the window in which the node can turn
 * a time into a slot (3k/f slots past its tip): 36 h on public networks, but
 * only 300 s on the Yaci devnet (k = 100, f = 1), where a 10-minute range was
 * refused by the ledger.
 */
export const VALIDITY_WINDOW_MS = 3 * 60_000;

/** A validity range in POSIX ms; `until` is left out only on Reclaim. */
export type Validity = { from: number; until?: number };

/**
 * Validity of a RegisterVisit (R5): both bounds finite, `start <= from` and
 * `until <= deadline`. `now` is the chain's time (its latest block), so `from`
 * is never ahead of the slot the node checks it against.
 */
export function registerValidity(
  now: number,
  start: bigint,
  deadline: bigint,
  windowMs = VALIDITY_WINDOW_MS,
): Required<Validity> {
  if (now < Number(start)) {
    throw new Error(`The period has not started: it starts at ${iso(start)}`);
  }
  return beforeDeadline(now, deadline, windowMs);
}

/**
 * Validity of an Approve or a Reject (A3, J2): both bounds finite and
 * `until <= deadline`.
 */
export function beforeDeadlineValidity(
  now: number,
  deadline: bigint,
  windowMs = VALIDITY_WINDOW_MS,
): Required<Validity> {
  return beforeDeadline(now, deadline, windowMs);
}

/**
 * Validity of a Reclaim (C2): a finite lower bound strictly after the
 * deadline. The upper bound stays open; Reclaim does not read it.
 */
export function reclaimValidity(now: number, deadline: bigint): Validity {
  if (now <= Number(deadline)) {
    throw new Error(`Reclaim opens after the deadline (${iso(deadline)})`);
  }
  return { from: now };
}

function beforeDeadline(
  now: number,
  deadline: bigint,
  windowMs: number,
): Required<Validity> {
  const until = Math.min(Number(deadline), now + windowMs);
  if (until <= now) {
    throw new Error(`The deadline has passed (${iso(deadline)})`);
  }
  return { from: now, until };
}

function iso(ms: bigint): string {
  return new Date(Number(ms)).toISOString();
}

/** The outputs a RegisterVisit must produce (R3, R4, R7, R8). */
export type RegisterPlan = {
  destination: Destination;
  /** The continuing allowance: the same datum with `kmAvailable - km`. */
  allowance: AllowanceDatum;
  /** Lovelace of the continuing allowance: the input's minus `amount`. */
  allowanceLovelace: bigint;
  visit: VisitDatum;
  /** Lovelace of the visit: `amount + deposit`. */
  visitLovelace: bigint;
};

/**
 * Work out a RegisterVisit from the spent allowance, the lovelace it holds,
 * the destination, and the worker's deposit. Pure; throws where the validator
 * would fail.
 */
export function planRegisterVisit(
  allowance: AllowanceDatum,
  allowanceLovelace: bigint,
  destinationId: string,
  deposit: bigint,
): RegisterPlan {
  const id = destinationId.toLowerCase();
  // R3: the first entry with this id, as the validator's `list.find` takes it.
  const destination = allowance.destinations.find((d) => d.id === id);
  if (destination === undefined) {
    throw new Error(`Destination ${destinationId} is not in this allowance`);
  }
  const km = destination.kmRoundTrip;
  if (km <= 0n || allowance.rate <= 0n) {
    throw new Error("Malformed allowance: km_round_trip and rate must be > 0");
  }
  if (km > allowance.kmAvailable) {
    throw new Error(
      `Not enough km left: the visit needs ${km}, ${allowance.kmAvailable} are available`,
    );
  }
  if (deposit < 0n) throw new Error("The deposit cannot be negative");
  const amount = km * allowance.rate;
  return {
    destination,
    allowance: { ...allowance, kmAvailable: allowance.kmAvailable - km },
    allowanceLovelace: allowanceLovelace - amount,
    visit: {
      kind: "Visit",
      funder: allowance.funder,
      worker: allowance.worker,
      destinationId: id,
      verifier: destination.verifier,
      km,
      amount,
      deposit,
      deadline: allowance.deadline,
    },
    visitLovelace: amount + deposit,
  };
}

/** Check the terms of a new allowance (the datum rules in the spec). */
export function checkAllowanceTerms(datum: AllowanceDatum): void {
  if (datum.destinations.length === 0) {
    throw new Error("An allowance needs at least one destination");
  }
  const ids = new Set(datum.destinations.map((d) => d.id.toLowerCase()));
  if (ids.size !== datum.destinations.length) {
    throw new Error("Destination ids must be unique");
  }
  for (const d of datum.destinations) {
    if (d.kmRoundTrip <= 0n) throw new Error(`Destination ${d.id}: km must be > 0`);
  }
  if (datum.rate <= 0n) throw new Error("The rate must be > 0 lovelace per km");
  if (datum.kmTotal <= 0n) throw new Error("km_total must be > 0");
  if (datum.kmAvailable < 0n || datum.kmAvailable > datum.kmTotal) {
    throw new Error("km_available must be between 0 and km_total");
  }
  if (datum.start >= datum.deadline) throw new Error("The deadline must be after the start");
}

// --- The contract ---------------------------------------------------------------

export type KmProofContractInput = {
  /** Reads chain state (UTxOs, protocol parameters, cost models) and submits. */
  provider: KmProofProvider;
  /**
   * The network transactions are built for: "preview", "preprod", "mainnet",
   * or a devnet's `customNetwork(...)`. Every address is checked against it.
   */
  network: NetworkInput;
  /**
   * The wallet that pays the fee, gets the change, and signs: the funder's,
   * the worker's or the verifier's, depending on the transaction.
   */
  wallet: TxWallet;
  /** The Settings instance that can pause the protocol. */
  settings: SettingsRef;
};

/** What the funder fixes when assigning an allowance. */
export type AllowanceTerms = {
  /** The worker's payment key hash. */
  worker: string;
  destinations: Destination[];
  kmTotal: bigint;
  /** Lovelace per km. */
  rate: bigint;
  /** Start and end of the period, POSIX ms. */
  start: bigint;
  deadline: bigint;
};

/** A UTxO at the `kmproof` address, with its datum read. */
export type KmProofUtxo<D extends KmProofDatum = KmProofDatum> = {
  utxo: Utxo;
  datum: D;
};

/**
 * Which UTxOs to list, by actor (payment key hash). Given fields must all
 * match. `verifier` matches a visit's verifier, or any destination's verifier
 * of an allowance.
 */
export type ActorFilter = { funder?: string; worker?: string; verifier?: string };

/** Options every builder takes. */
export type BuildOptions = {
  /**
   * The chain's current time, POSIX ms. Read from the provider's latest block
   * when left out.
   */
  now?: number;
  /**
   * A UTxO of the wallet to put up as collateral, with a collateral return for
   * what the fee does not need: it is forfeited only if a script fails, which
   * the builder rules out by evaluating them first. Only the transactions that
   * run the script take collateral (all but assignAllowance). Given, exactly
   * this input is used, none is added. Left out, the builder chooses among the
   * wallet's UTxOs, and asks a CIP-30 wallet's getCollateral only when none
   * covers it.
   */
  collateral?: UtxoInput;
};

/** Where Approve, Reject and Reclaim pay. */
export type PayoutOptions = BuildOptions & {
  /**
   * The worker's address. Any address whose payment key is the worker's
   * (with or without a stake credential). Left out, the address the worker
   * spent from in the chain's history (`payoutAddressOf`), else the key's
   * enterprise address.
   */
  workerAddress?: string;
  /** The funder's address (Reject), on the same terms as `workerAddress`. */
  funderAddress?: string;
};

/** Placeholder for the deposit while sizing the visit output (see `deposit`). */
const DEPOSIT_PLACEHOLDER = 0xffff_ffffn;

export class KmProofContract {
  private readonly provider: KmProofProvider;
  private readonly wallet: TxWallet;
  private readonly settings: SettingsRef;
  private readonly builder: TxBuilder;
  /** The validator with the Settings parameters applied (double CBOR). */
  readonly script: string;
  /** Hash of `script`: the payment credential of every kmproof UTxO. */
  readonly scriptHash: string;
  /** The script's enterprise address, where allowances are locked. */
  readonly address: string;

  constructor(input: KmProofContractInput) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.settings = input.settings;
    // One builder builds every transaction. It reads protocol parameters and
    // cost models from the provider, and works out the script's execution
    // units with Mesh's local evaluator.
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    // The two parameters fix which Settings instance can pause the protocol;
    // a different instance gives a different script, and a different address.
    this.script = applyParamsToScript(getBundledKmProofValidator(), [
      input.settings.policyId,
      input.settings.tokenName,
    ]);
    this.scriptHash = resolveScriptHash(this.script, LANGUAGE_VERSION);
    this.address = this.builder.scriptAddress({
      code: this.script,
      version: LANGUAGE_VERSION,
    });
  }

  // --- Transactions -------------------------------------------------------------

  /**
   * Assign allowance (funder). Locks `kmTotal * rate` plus a min-ADA reserve
   * at the script address, with a fresh `Allowance` datum. The funder is the
   * wallet's payment key. No script runs, so nothing on chain checks the
   * datum (spec "Unchecked creation"): the terms are checked here.
   */
  assignAllowance = async (terms: AllowanceTerms): Promise<BuiltTx> => {
    const funder = await this.walletKeyHash();
    const datum: AllowanceDatum = {
      kind: "Allowance",
      funder,
      worker: terms.worker.toLowerCase(),
      destinations: terms.destinations.map((d) => ({
        ...d,
        id: d.id.toLowerCase(),
        verifier: d.verifier.toLowerCase(),
      })),
      kmTotal: terms.kmTotal,
      kmAvailable: terms.kmTotal,
      rate: terms.rate,
      start: terms.start,
      deadline: terms.deadline,
    };
    checkAllowanceTerms(datum);

    const params = await this.protocolParams();
    // A Reject pays each visit's `amount` to the funder as its own output, so
    // every destination's amount must be a valid output on its own.
    const funderMin = minCoin(
      output({ address: this.keyAddress(funder), value: {} }),
      params,
    );
    for (const d of datum.destinations) {
      if (d.kmRoundTrip * datum.rate < funderMin) {
        throw new Error(
          `Destination ${d.id}: one visit is worth ${d.kmRoundTrip * datum.rate} ` +
            `lovelace, below the ${funderMin} a payment output needs. Raise the rate.`,
        );
      }
    }

    // The reserve keeps the allowance a valid output when every km is spent.
    const allowanceOut = (lovelace?: bigint) =>
      output({
        address: this.address,
        value: lovelace === undefined ? {} : { lovelace },
        datum: { type: "inline", data: { type: "CBOR", content: datumToCbor(datum) } },
        label: "allowance",
      });
    const reserve = minCoin(allowanceOut(), params);

    return this.builder.build([allowanceOut(datum.kmTotal * datum.rate + reserve)], {
      payer: this.wallet,
    });
  };

  /**
   * Register visit (worker). Spends the allowance and splits it into the
   * continuing allowance (`kmAvailable - km`, `amount` less lovelace) and a
   * `Visit` holding `amount + deposit`, both at the allowance's own address.
   * The km and the verifier come from the allowance, never from the worker.
   * Reads Settings as a reference input: fails while the protocol is paused.
   */
  registerVisit = async (
    allowanceUtxo: UtxoInput,
    destinationId: string,
    options: BuildOptions = {},
  ): Promise<BuiltTx> => {
    const { utxo, datum } = this.readOwn(allowanceUtxo, "Allowance");
    const settingsUtxo = await this.settingsUtxo();
    const now = options.now ?? (await this.chainNow());
    const window = registerValidity(now, datum.start, datum.deadline);

    // Size the visit output with a deposit of the same CBOR size as the real
    // one, then take the min-ADA that output needs as the deposit.
    const sizing = planRegisterVisit(datum, utxo.value.lovelace, destinationId, DEPOSIT_PLACEHOLDER);
    const deposit = await this.minLovelace(this.datumOutput(utxo.address, sizing.visit));
    const plan = planRegisterVisit(datum, utxo.value.lovelace, destinationId, deposit);

    return this.build([
      this.spendOwn(utxo, { kind: "RegisterVisit", destinationId: plan.visit.destinationId }),
      referenceInput({ utxo: settingsUtxo, label: "settings" }),
      // R6: both outputs at the spent input's full address (stake included).
      this.datumOutput(utxo.address, plan.allowance, plan.allowanceLovelace, "allowance"),
      this.datumOutput(utxo.address, plan.visit, plan.visitLovelace, "visit"),
      guard.pubKey({ keyHash: datum.worker, label: "worker" }),
      validity(window),
    ], options);
  };

  /**
   * Approve (verifier). Pays `amount + deposit` to the worker. Reads Settings
   * as a reference input: fails while the protocol is paused.
   */
  approve = async (visitUtxo: UtxoInput, options: PayoutOptions = {}): Promise<BuiltTx> => {
    const { utxo, datum } = this.readOwn(visitUtxo, "Visit");
    const settingsUtxo = await this.settingsUtxo();
    const now = options.now ?? (await this.chainNow());
    const worker = await this.payTo(utxo, datum.worker, options.workerAddress, "workerAddress");

    return this.build([
      this.spendOwn(utxo, { kind: "Approve" }),
      referenceInput({ utxo: settingsUtxo, label: "settings" }),
      output({ address: worker, value: { lovelace: datum.amount + datum.deposit }, label: "worker" }),
      guard.pubKey({ keyHash: datum.verifier, label: "verifier" }),
      validity(beforeDeadlineValidity(now, datum.deadline)),
    ], options);
  };

  /**
   * Reject (verifier). Returns `amount` to the funder and `deposit` to the
   * worker; one output of both when they are the same key (J3). Never paused:
   * no Settings reference input.
   */
  reject = async (visitUtxo: UtxoInput, options: PayoutOptions = {}): Promise<BuiltTx> => {
    const { utxo, datum } = this.readOwn(visitUtxo, "Visit");
    const now = options.now ?? (await this.chainNow());
    const worker = await this.payTo(utxo, datum.worker, options.workerAddress, "workerAddress");
    const payouts =
      datum.funder === datum.worker
        ? [output({ address: worker, value: { lovelace: datum.amount + datum.deposit }, label: "worker" })]
        : [
            output({
              address: await this.payTo(utxo, datum.funder, options.funderAddress, "funderAddress"),
              value: { lovelace: datum.amount },
              label: "funder",
            }),
            output({ address: worker, value: { lovelace: datum.deposit }, label: "worker" }),
          ];

    return this.build([
      this.spendOwn(utxo, { kind: "Reject" }),
      ...payouts,
      guard.pubKey({ keyHash: datum.verifier, label: "verifier" }),
      validity(beforeDeadlineValidity(now, datum.deadline)),
    ], options);
  };

  /**
   * Reclaim (funder), after the deadline. An allowance comes back whole; a
   * visit pays its `deposit` to the worker and the rest comes back. What comes
   * back is the wallet's change. Never paused: no Settings reference input.
   */
  reclaim = async (utxoInput: UtxoInput, options: PayoutOptions = {}): Promise<BuiltTx> => {
    const { utxo, datum } = this.readOwn(utxoInput);
    const now = options.now ?? (await this.chainNow());
    const parts: TxPart[] = [
      this.spendOwn(utxo, { kind: "Reclaim" }),
      guard.pubKey({ keyHash: datum.funder, label: "funder" }),
      validity(reclaimValidity(now, datum.deadline)),
    ];
    if (datum.kind === "Visit") {
      const worker = await this.payTo(utxo, datum.worker, options.workerAddress, "workerAddress");
      parts.push(output({ address: worker, value: { lovelace: datum.deposit }, label: "worker" }));
    }
    return this.build(parts, options);
  };

  // --- Reading the chain --------------------------------------------------------

  /**
   * The UTxOs at the script address whose datum reads as an Allowance or a
   * Visit, filtered by actor. UTxOs with a missing or malformed datum are
   * skipped: anyone can lock anything at a script address.
   */
  listUtxos = async (filter: ActorFilter = {}): Promise<KmProofUtxo[]> => {
    const utxos = await this.provider.fetchAddressUTxOs(this.address);
    const found: KmProofUtxo[] = [];
    for (const raw of utxos) {
      const utxo = toUtxo(raw);
      const datum = readDatum(utxo);
      if (datum !== undefined && matchesActor(datum, filter)) found.push({ utxo, datum });
    }
    return found;
  };

  /** The allowances of a funder or a worker (or both, when both are given). */
  listAllowances = async (
    filter: Omit<ActorFilter, "verifier"> = {},
  ): Promise<KmProofUtxo<AllowanceDatum>[]> =>
    (await this.listUtxos(filter)).filter(
      (u): u is KmProofUtxo<AllowanceDatum> => u.datum.kind === "Allowance",
    );

  /** The pending visits of a funder, a worker, or a verifier. */
  listVisits = async (filter: ActorFilter = {}): Promise<KmProofUtxo<VisitDatum>[]> =>
    (await this.listUtxos(filter)).filter(
      (u): u is KmProofUtxo<VisitDatum> => u.datum.kind === "Visit",
    );

  // --- Helpers ------------------------------------------------------------------

  /** The wallet's payment key hash. */
  walletKeyHash = async (): Promise<string> => {
    const { changeAddress } = await this.builder.readPayer(this.wallet);
    const { pubKeyHash } = deserializeAddress(changeAddress);
    if (!pubKeyHash) throw new Error("The wallet's address has no payment key");
    return pubKeyHash;
  };

  /**
   * The address to pay `keyHash` at for a UTxO of this script: the full
   * address (stake credential included) the key spent from in the transaction
   * that created the UTxO, or in those before it along the allowance chain
   * back to the Assign (see keyAddressFromHistory). The validator checks
   * payment credentials only (A4, J3, C3), so any address of the key is
   * accepted, but wallets show only the full one. Falls back to the key's
   * enterprise address when none is found or the lookup fails.
   */
  payoutAddressOf = async (utxoInput: UtxoInput, keyHash: string): Promise<string> => {
    const { txHash } = toUtxo(utxoInput);
    try {
      const found = await keyAddressFromHistory(this.provider, this.scriptHash, txHash, keyHash);
      if (found !== undefined) return found;
    } catch {
      // The history could not be read: pay the enterprise address.
    }
    return this.keyAddress(keyHash);
  };

  /** The chain's time: its latest block's, POSIX ms. */
  private async chainNow(): Promise<number> {
    const block = await this.provider.get("blocks/latest");
    return Number(block.time) * 1000;
  }

  private async protocolParams(): Promise<Protocol> {
    return (await this.builder.chain()).params;
  }

  /** The min-ADA an output needs, from the protocol's `coinsPerUtxoSize`. */
  private async minLovelace(part: OutputPart): Promise<bigint> {
    return minCoin(part, await this.protocolParams());
  }

  private async settingsUtxo(): Promise<UTxO> {
    const utxo = await findSettingsUtxo(this.provider, this.settings);
    if (utxo === undefined) {
      throw new Error(
        `Settings UTxO not found at ${this.settings.address}. ` +
          "Launch the Settings instance first (`just settings-init`).",
      );
    }
    return utxo;
  }

  /** Read a UTxO at this script with the expected datum variant. */
  private readOwn(given: UtxoInput): KmProofUtxo;
  private readOwn<K extends KmProofDatum["kind"]>(
    given: UtxoInput,
    kind: K,
  ): KmProofUtxo<Extract<KmProofDatum, { kind: K }>>;
  private readOwn(given: UtxoInput, kind?: KmProofDatum["kind"]): KmProofUtxo {
    const utxo = toUtxo(given);
    if (deserializeAddress(utxo.address).scriptHash !== this.scriptHash) {
      throw new Error(`${utxo.txHash}#${utxo.outputIndex} is not at the kmproof script`);
    }
    const datum = readDatum(utxo);
    if (datum === undefined) {
      throw new Error(`${utxo.txHash}#${utxo.outputIndex} has no readable kmproof datum`);
    }
    if (kind !== undefined && datum.kind !== kind) {
      throw new Error(`${utxo.txHash}#${utxo.outputIndex} holds a ${datum.kind}, not a ${kind}`);
    }
    return { utxo, datum };
  }

  private spendOwn(utxo: Utxo, redeemer: Parameters<typeof redeemerToCbor>[0]): TxPart {
    return spend.plutus({
      utxo,
      script: { code: this.script, version: LANGUAGE_VERSION },
      redeemer: { data: { type: "CBOR", content: redeemerToCbor(redeemer) } },
      datum: "inline",
      label: redeemer.kind,
    });
  }

  private datumOutput(
    address: string,
    datum: KmProofDatum,
    lovelace?: bigint,
    label?: string,
  ): OutputPart {
    return output({
      address,
      value: lovelace === undefined ? {} : { lovelace },
      datum: { type: "inline", data: { type: "CBOR", content: datumToCbor(datum) } },
      label,
    });
  }

  /** The enterprise address of a payment key on the builder's network. */
  private keyAddress(keyHash: string): string {
    return serializeAddressObj(pubKeyAddress(keyHash), this.builder.network.networkId);
  }

  /**
   * Where to pay `keyHash` for a UTxO of this script: `given` if its payment
   * key is `keyHash`; else the full address the key spent from in the
   * transactions that led to the UTxO (see payoutAddressOf).
   */
  private async payTo(utxo: Utxo, keyHash: string, given: string | undefined, field: string): Promise<string> {
    if (given === undefined) return this.payoutAddressOf(utxo, keyHash);
    if (deserializeAddress(given).pubKeyHash !== keyHash) {
      throw new Error(`${field}: its payment key is not ${keyHash}`);
    }
    return given;
  }

  /**
   * Build; with a collateral UTxO given, put it up and keep it out of the
   * inputs, so it stays for the next transaction, unless the other UTxOs
   * cannot pay: then it may be spent too.
   */
  private async build(parts: TxPart[], options: BuildOptions = {}): Promise<BuiltTx> {
    if (options.collateral === undefined) return this.builder.build(parts, { payer: this.wallet });
    const put = toUtxo(options.collateral);
    const ref = `${put.txHash}#${put.outputIndex}`;
    const withCollateral = [...parts, collateral({ utxo: put, label: "collateral" })];
    try {
      return await this.builder.build(withCollateral, {
        payer: this.wallet,
        topUpCollateral: false,
        canSelect: (u) => `${u.txHash}#${u.outputIndex}` !== ref,
      });
    } catch (err) {
      if (!TxBuildError.is(err, "INSUFFICIENT_FUNDS")) throw err;
      return this.builder.build(withCollateral, { payer: this.wallet, topUpCollateral: false });
    }
  }
}

// --- Payout addresses from the chain's history -----------------------------------

/** An input or output of a transaction, as Blockfrost's `txs/{hash}/utxos` gives it. */
export type TxIo = {
  address: string;
  tx_hash?: string;
  output_index?: number;
  collateral?: boolean;
  reference?: boolean;
};

/** What `keyAddressFromHistory` reads: a Blockfrost-compatible `get`. */
export type HistoryFetcher = { get(url: string): Promise<unknown> };

/** Transactions walked back at most: each RegisterVisit adds one to the chain. */
export const MAX_HISTORY_HOPS = 64;

/**
 * The address `keyHash` spent from among a transaction's inputs: one whose
 * payment key it is, preferring one with a stake credential (the one a wallet
 * shows). Reference inputs are someone else's reads and are skipped.
 */
export function keyAddressAmong(inputs: readonly TxIo[], keyHash: string): string | undefined {
  let enterprise: string | undefined;
  for (const io of inputs) {
    if (io.reference) continue;
    let parts: ReturnType<typeof deserializeAddress>;
    try {
      parts = deserializeAddress(io.address);
    } catch {
      continue;
    }
    if (parts.pubKeyHash !== keyHash) continue;
    if (parts.stakeCredentialHash || parts.stakeScriptCredentialHash) return io.address;
    enterprise ??= io.address;
  }
  return enterprise;
}

function isScriptInput(io: TxIo, scriptHash: string): boolean {
  if (io.reference || io.collateral) return false;
  try {
    return deserializeAddress(io.address).scriptHash === scriptHash;
  } catch {
    return false;
  }
}

/**
 * The address `keyHash` spent from, found by walking back from transaction
 * `txHash`: its inputs first; when the key is not among them, the transaction
 * that created its script input (the allowance it continued), and so on. A
 * Visit's worker is found in the RegisterVisit that created it (the worker
 * pays it); an Allowance's funder, in the Assign at the start of the chain.
 * Undefined after MAX_HISTORY_HOPS, or when a transaction spends no script
 * input.
 */
export async function keyAddressFromHistory(
  fetcher: HistoryFetcher,
  scriptHash: string,
  txHash: string,
  keyHash: string,
  maxHops = MAX_HISTORY_HOPS,
): Promise<string | undefined> {
  let hash: string | undefined = txHash;
  for (let hop = 0; hash !== undefined && hop < maxHops; hop++) {
    const tx = (await fetcher.get(`txs/${hash}/utxos`)) as { inputs?: TxIo[] } | undefined;
    const inputs = tx?.inputs ?? [];
    const found = keyAddressAmong(inputs, keyHash);
    if (found !== undefined) return found;
    hash = inputs.find((io) => isScriptInput(io, scriptHash))?.tx_hash;
  }
  return undefined;
}

/** The datum of a kmproof UTxO, or undefined if it has none or it is malformed. */
export function readDatum(utxo: Utxo): KmProofDatum | undefined {
  if (utxo.datum?.type !== "inline") return undefined;
  try {
    return datumFromCbor(utxo.datum.data.content);
  } catch {
    return undefined;
  }
}

function matchesActor(datum: KmProofDatum, filter: ActorFilter): boolean {
  if (filter.funder !== undefined && datum.funder !== filter.funder.toLowerCase()) return false;
  if (filter.worker !== undefined && datum.worker !== filter.worker.toLowerCase()) return false;
  if (filter.verifier !== undefined) {
    const v = filter.verifier.toLowerCase();
    const ok =
      datum.kind === "Visit"
        ? datum.verifier === v
        : datum.destinations.some((d) => d.verifier === v);
    if (!ok) return false;
  }
  return true;
}
