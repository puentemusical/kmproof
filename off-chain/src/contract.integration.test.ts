import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { type BuiltTx, MeshWallet, stringToHex, type Utxo, YaciProvider } from "@meshsdk/core";
import { beforeAll, describe, expect, it } from "vitest";

import { hasBundledBlueprint, KmProofContract, type KmProofUtxo } from "./contract.js";
import type { AllowanceDatum, VisitDatum } from "./datum.js";
import { resolveNetwork, waitForTx, waitUntil } from "./node.js";
import { chainTime, launchSettings, ProtocolSettings } from "./settings.js";

// End-to-end integration test of KmProof against a real local devnet (Yaci
// DevKit), one wallet per actor (admin, funder, worker, verifier):
//
//   1. approve cycle: assign an allowance, register a visit, approve it
//   2. two visits on the same allowance
//   3. reject cycle
//   4. paused protocol: register and approve are rejected, reject still works
//   5. reclaim after the deadline (an allowance with a near deadline)
//
// The steps share chain state and run in order. Gated so it runs ONLY when a
// devnet is available and the on-chain blueprint has been built:
//
//   • INDEXER_URL — written to ../.env by `just -f devnet/Justfile dev`, or
//     exported by the devnet component's ephemeral `just test`.
//   • a bundled blueprint — produced by the on-chain `just build`.
//
// Otherwise it skips, so `just test` stays green with no devnet. This file ends
// in `.test.ts`, so it is excluded from the library build (tsconfig).

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();

// When set (by the end-to-end CI smoke test), a skip is a failure — but only
// once a devnet is actually live (INDEXER_URL set).
const requireDevnet = (process.env.CARDANO_INIT_REQUIRE_DEVNET ?? "").trim() !== "";

if (requireDevnet && indexerUrl !== "" && !hasBundledBlueprint()) {
  describe("KmProof on a Yaci devnet", () => {
    it("must run under CARDANO_INIT_REQUIRE_DEVNET (devnet is live)", () => {
      throw new Error(
        "Devnet is live but no bundled blueprint — build the on-chain component first.",
      );
    });
  });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Poll `fn` until `ok(result)` or we run out of tries. */
async function poll<T>(
  fn: () => Promise<T>,
  ok: (v: T) => boolean,
  tries = 60,
  ms = 1000,
): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i++) {
    last = await fn();
    if (ok(last)) return last;
    await wait(ms);
  }
  throw new Error("timed out waiting for the devnet to reach the expected state");
}

// The allowance's terms: two schools, 0.1 ADA per km.
const SCHOOL_A = stringToHex("SCH-001");
const SCHOOL_B = stringToHex("SCH-002");
const KM_A = 120n;
const KM_B = 80n;
const RATE = 100_000n;
const KM_TOTAL = 500n;

type Actor = { wallet: MeshWallet; address: string; keyHash: string; contract: KmProofContract };

(canRun ? describe : describe.skip)("KmProof on a Yaci devnet", () => {
  const provider = new YaciProvider(indexerUrl, adminUrl);
  let admin: Actor;
  let funder: Actor;
  let worker: Actor;
  let verifier: Actor;
  let settings: ProtocolSettings;

  /** Sign with the builder's wallet, submit, and wait until it is indexed. */
  async function submit(built: BuiltTx): Promise<string> {
    await built.sign();
    try {
      await built.submit();
    } catch (err) {
      // Show why the ledger refused it, which the error message leaves out.
      const e = err as { details?: unknown; cause?: unknown };
      console.error("submit failed:", JSON.stringify(e.details ?? e.cause ?? err, null, 1));
      throw err;
    }
    await waitForTx(provider, built.txHash);
    return built.txHash;
  }

  /** The output a transaction made with this part label, as a Utxo. */
  function outputOf(built: BuiltTx, label: string): Utxo {
    const out = built.outputs.find((o) => o.label === label);
    if (out === undefined) throw new Error(`no output labelled ${label}`);
    return out;
  }

  /** Lovelace that a transaction paid to an address. */
  async function paidTo(txHash: string, address: string): Promise<bigint> {
    const utxos = await provider.fetchUTxOs(txHash);
    return utxos
      .filter((u) => u.output.address === address)
      .flatMap((u) => u.output.amount)
      .filter((a) => a.unit === "lovelace")
      .reduce((sum, a) => sum + BigInt(a.quantity), 0n);
  }

  /** The kmproof UTxO with this out ref, as the contract lists it. */
  async function listed(utxo: Utxo): Promise<KmProofUtxo | undefined> {
    return (await funder.contract.listUtxos()).find(
      (u) => u.utxo.txHash === utxo.txHash && u.utxo.outputIndex === utxo.outputIndex,
    );
  }

  async function setPaused(paused: boolean): Promise<void> {
    const proposal = await settings.proposePaused(paused);
    await submit(proposal.built);
    await waitUntil(provider, proposal.applyAfter);
    await submit(await settings.apply());
    expect(await settings.read()).toEqual({ paused, pending: null });
  }

  /** Assign an allowance over [start, deadline]; returns its UTxO. */
  async function assign(start: bigint, deadline: bigint): Promise<Utxo> {
    const built = await funder.contract.assignAllowance({
      worker: worker.keyHash,
      destinations: [
        { id: SCHOOL_A, kmRoundTrip: KM_A, verifier: verifier.keyHash },
        { id: SCHOOL_B, kmRoundTrip: KM_B, verifier: verifier.keyHash },
      ],
      kmTotal: KM_TOTAL,
      rate: RATE,
      start,
      deadline,
    });
    await submit(built);
    return outputOf(built, "allowance");
  }

  /** Register a visit; returns the continuing allowance and the visit. */
  async function register(
    allowance: Utxo,
    school: string,
  ): Promise<{ allowance: Utxo; visit: Utxo }> {
    const built = await worker.contract.registerVisit(allowance, school);
    await submit(built);
    return { allowance: outputOf(built, "allowance"), visit: outputOf(built, "visit") };
  }

  beforeAll(async () => {
    const network = await resolveNetwork(
      {
        network: "preview",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: [],
      },
      provider,
    );

    // A fresh throwaway wallet per actor, funded by the devnet faucet: a small
    // UTxO usable as collateral and a large one to spend. NOTE: Yaci's topup
    // amount is in ADA, not lovelace. All wallets share the one provider, so
    // a submit clears the UTxO cache every wallet reads through.
    const newWallet = async (): Promise<MeshWallet> => {
      const brewed = MeshWallet.brew();
      const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
      const wallet = new MeshWallet({
        networkId: 0,
        fetcher: provider,
        submitter: provider,
        key: { type: "mnemonic", words },
      });
      await wallet.init();
      const address = await wallet.getChangeAddress();
      await provider.addressTopup(address, "10");
      await provider.addressTopup(address, "1000");
      await poll(
        () => provider.fetchAddressUTxOs(address),
        (utxos) => utxos.length >= 2,
      );
      return wallet;
    };
    const wallets = {
      admin: await newWallet(),
      funder: await newWallet(),
      worker: await newWallet(),
      verifier: await newWallet(),
    };

    // The admin launches the Settings instance, unpaused; every actor's
    // contract is bound to it.
    const launch = await launchSettings({
      provider,
      wallet: wallets.admin,
      network,
      applyDelay: 0,
    });
    await submit(launch.built);
    settings = new ProtocolSettings({
      provider,
      wallet: wallets.admin,
      network,
      deployment: launch.deployment,
    });
    expect(await settings.read()).toEqual({ paused: false, pending: null });

    const actor = async (wallet: MeshWallet): Promise<Actor> => {
      const contract = new KmProofContract({ provider, network, wallet, settings: settings.ref });
      return {
        wallet,
        address: await wallet.getChangeAddress(),
        keyHash: await contract.walletKeyHash(),
        contract,
      };
    };
    admin = await actor(wallets.admin);
    funder = await actor(wallets.funder);
    worker = await actor(wallets.worker);
    verifier = await actor(wallets.verifier);
    expect(new Set([admin, funder, worker, verifier].map((a) => a.keyHash)).size).toBe(4);
  }, 300_000);

  // The long-deadline allowance the first four steps share.
  let allowance: Utxo;
  // Two visits registered by step 2, used by steps 3 and 4.
  let visitB: Utxo;
  let visitA2: Utxo;

  it("1. approve cycle: assign, register, approve pays the worker", async () => {
    const now = BigInt(await chainTime(provider));
    allowance = await assign(now - 60_000n, now + 3_600_000n);
    const locked = await listed(allowance);
    expect(locked?.datum).toMatchObject({ kind: "Allowance", kmAvailable: KM_TOTAL });
    expect(await funder.contract.listAllowances({ worker: worker.keyHash })).toHaveLength(1);

    const reg = await register(allowance, SCHOOL_A);
    allowance = reg.allowance;
    const visit = (await listed(reg.visit))?.datum as VisitDatum;
    // The km and the verifier come from the allowance (R3).
    expect(visit).toMatchObject({ km: KM_A, amount: KM_A * RATE, verifier: verifier.keyHash });
    expect(visit.deposit).toBeGreaterThan(0n);
    expect(((await listed(allowance))?.datum as AllowanceDatum).kmAvailable).toBe(
      KM_TOTAL - KM_A,
    );

    // The verifier names its collateral (BuildOptions.collateral), as the web
    // app does for wallets that cannot set one: a lovelace-only UTxO of at
    // least 5 ADA, used as given, with a collateral return.
    const pure = (await verifier.wallet.getUtxos()).find(
      (u) => u.output.amount.length === 1 && BigInt(u.output.amount[0]!.quantity) >= 5_000_000n,
    );
    expect(pure).toBeDefined();
    // No workerAddress: the contract finds the worker's full address (stake
    // included) in the RegisterVisit that created the visit.
    const approveBuilt = await verifier.contract.approve(reg.visit, { collateral: pure! });
    const pureRef = `${pure!.input.txHash}#${pure!.input.outputIndex}`;
    expect(approveBuilt.collateral?.inputs.map((u) => `${u.txHash}#${u.outputIndex}`)).toEqual([pureRef]);
    expect(approveBuilt.collateral?.return).toBeDefined();
    // The collateral UTxO is kept out of the inputs, for the next transaction.
    expect(approveBuilt.inputs.map((u) => `${u.txHash}#${u.outputIndex}`)).not.toContain(pureRef);
    const approveTx = await submit(approveBuilt);
    expect(await paidTo(approveTx, worker.address)).toBe(visit.amount + visit.deposit);
    expect(await listed(reg.visit)).toBeUndefined();
  }, 300_000);

  it("2. two visits on the same allowance", async () => {
    const first = await register(allowance, SCHOOL_B);
    const second = await register(first.allowance, SCHOOL_A);
    allowance = second.allowance;
    visitB = first.visit;
    visitA2 = second.visit;

    expect(((await listed(allowance))?.datum as AllowanceDatum).kmAvailable).toBe(
      KM_TOTAL - KM_A - KM_B - KM_A,
    );
    const pending = await verifier.contract.listVisits({ verifier: verifier.keyHash });
    expect(pending.map((v) => v.datum.destinationId).sort()).toEqual([SCHOOL_A, SCHOOL_B].sort());
  }, 300_000);

  it("3. reject cycle: amount to the funder, deposit to the worker", async () => {
    const visit = (await listed(visitB))?.datum as VisitDatum;
    // No addresses given: the worker's comes from the RegisterVisit, the
    // funder's from walking the allowance chain back to the Assign.
    const rejectTx = await submit(await verifier.contract.reject(visitB));
    expect(await paidTo(rejectTx, funder.address)).toBe(visit.amount);
    expect(await paidTo(rejectTx, worker.address)).toBe(visit.deposit);
    expect(await listed(visitB)).toBeUndefined();
  }, 300_000);

  it("4. paused: register and approve are rejected, reject still works", async () => {
    await setPaused(true);
    try {
      // Mesh evaluates the scripts while building: the validator fails (R2, A2).
      await expect(worker.contract.registerVisit(allowance, SCHOOL_B)).rejects.toThrow(
        /script evaluation failed/,
      );
      await expect(
        verifier.contract.approve(visitA2, { workerAddress: worker.address }),
      ).rejects.toThrow(/script evaluation failed/);
      // G3: Reject never reads Settings, so a pause cannot lock the funds.
      await submit(
        await verifier.contract.reject(visitA2, {
          funderAddress: funder.address,
          workerAddress: worker.address,
        }),
      );
      expect(await listed(visitA2)).toBeUndefined();
    } finally {
      await setPaused(false);
    }
    // Unpaused, registering works again.
    const reg = await register(allowance, SCHOOL_B);
    allowance = reg.allowance;
    expect((await listed(reg.visit))?.datum.kind).toBe("Visit");
    // Two Settings changes: each apply waits out its proposal's validity
    // window (PROPOSE_TTL_MS, 180 s in ./settings.ts).
  }, 900_000);

  it("5. reclaim after the deadline: visit (deposit to the worker) and allowance", async () => {
    // A second allowance whose deadline is 60 s away.
    const now = BigInt(await chainTime(provider));
    const deadline = now + 60_000n;
    const short = await assign(now - 60_000n, deadline);
    const reg = await register(short, SCHOOL_A);
    const visit = (await listed(reg.visit))?.datum as VisitDatum;

    // Before the deadline the builder refuses (C2 needs lower bound > deadline).
    await expect(funder.contract.reclaim(reg.visit)).rejects.toThrow(/after the deadline/);

    await waitUntil(provider, Number(deadline) + 1_000);
    const reclaimVisitTx = await submit(await funder.contract.reclaim(reg.visit));
    expect(await paidTo(reclaimVisitTx, worker.address)).toBe(visit.deposit);
    await submit(await funder.contract.reclaim(reg.allowance));

    expect(await listed(reg.visit)).toBeUndefined();
    expect(await listed(reg.allowance)).toBeUndefined();
  }, 300_000);
});
