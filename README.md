# KmProof

**Live demo: https://kmproof.vercel.app** (Cardano preprod, Lace wallet, test ADA from the preprod faucet)

**Verifiable mileage reimbursements for field staff, on Cardano.** A funder
locks a period allowance for a worker. Each trip is paid only when the verifier
at the destination confirms the visit on site. This reduces reimbursement fraud
and makes every payment auditable. It does not eliminate fraud: see
[Known limits](SECURITY.md#known-limits).

## Problem, customer and business model

**Problem.** Organizations with field staff (inspectors, school supervisors,
technicians, NGO field teams) reimburse travel from self-reported claims:
kilometres driven and places visited. Nobody can check those claims at scale.
Padded distances and visits that never happened are hard to detect and costly
to audit afterwards.

**Customer.** The customer is whoever pays the reimbursements: a company, a
public agency or an NGO. In the protocol this party is the **funder**. Workers
and verifiers use the app but do not pay for it.

**Business model.**
- **SaaS subscription** per organization: the off-chain tooling around the
  contract, meaning the roster of workers, destinations and verifiers,
  allowance assignment, and reports for audit and accounting.
- **An on-chain fee** on each payment the contract releases. This is planned:
  the deployed validator does not charge a fee yet.

**Roadmap.**
1. **Stablecoin payments** instead of ADA, so a reimbursement keeps its value.
2. **Fiat mode.** The contract records the approval as an approval token and
   does not move the money; the organization pays in fiat through its usual
   payroll.
3. **Multisig funder**, so that no single person controls an organization's
   allowances.
4. **A real pilot** with one organization and its field staff.

## How it works

| Role | Who | Signs |
|---|---|---|
| **Funder** | The paying organization | Assign, Reclaim |
| **Worker** | The person who travels | Register |
| **Verifier** | Someone at the destination, one per destination | Approve, Reject |

**Assign → Register → Approve / Reject → Reclaim**

1. **Assign.** The funder locks an allowance at the script address. The
   allowance holds `km_total × rate` lovelace plus a min-ADA reserve. Its
   datum lists the worker, the destinations with their round-trip km and
   verifier, the rate, and the period.
2. **Register.** The worker registers a visit to a destination. The allowance
   is split in two: the rest of the allowance continues, and a visit output
   reserves `km × rate`. The km come from the allowance, never from the
   worker.
3. **Approve or Reject.** That destination's verifier decides the visit.
   - **Approve:** the worker is paid.
   - **Reject:** the amount goes back to the funder.

   In both cases the worker gets back the min-ADA deposit they locked with the
   visit.
4. **Reclaim.** After the deadline, the funder takes back whatever is left.

All of this is enforced by one Plutus V3 spending validator, `kmproof`
(Aiken), which guards both kinds of UTxO. Its rules are listed in
[SECURITY.md](SECURITY.md#on-chain-rules), and the full protocol is in
[`spec/kmproof.md`](spec/kmproof.md).

**Pause.** An admin can pause the protocol through a **Settings** instance
from IOG's [contracts-library](https://github.com/input-output-hk/contracts-library)
(beta). While its `pause_protocol` flag is true, Register and Approve fail.
**Reject and Reclaim never read Settings, so a pause can never lock funds.**
The validator takes the Settings NFT as its parameters, so the script address
is bound to one Settings instance.

## Deployment on preprod

| | |
|---|---|
| kmproof script address | [`addr_test1wqh7afwykn744nccat4a83jct4ueas4eesan0qy82ph2rfcwpdp6j`](https://preprod.cardanoscan.io/address/addr_test1wqh7afwykn744nccat4a83jct4ueas4eesan0qy82ph2rfcwpdp6j) |
| kmproof script hash | `2feea5c4b4fd5acf18eaebd3c6585d799ec2b9cc3b378087506ea1a7` (Plutus V3, Aiken v1.1.24) |
| Settings policy id | [`ce86751521a5fcdcb504f3de87f7d37f29d9637cd631b0b1d2d75435`](https://preprod.cardanoscan.io/tokenPolicy/ce86751521a5fcdcb504f3de87f7d37f29d9637cd631b0b1d2d75435) |
| Settings token name | `settings` (hex `73657474696e6773`) |
| Settings address | [`addr_test1wr8gvag4yxjleh94qneaaplh6dljnktr0ntrrv936tt4gdghz60mp`](https://preprod.cardanoscan.io/address/addr_test1wr8gvag4yxjleh94qneaaplh6dljnktr0ntrrv936tt4gdghz60mp) |
| Settings launch tx | [`d75e9c85c0934cde5b0828330a821b253007bf2fc1f3cf6bf277467a1b76fd13`](https://preprod.cardanoscan.io/transaction/d75e9c85c0934cde5b0828330a821b253007bf2fc1f3cf6bf277467a1b76fd13) (2026-12-11) |

The Settings deployment is committed in
[`off-chain/settings.json`](off-chain/settings.json). The app compiles the
validator from source and checks that the address it computes matches the
address above.

## Evidence

- [`docs/preprod-run.md`](docs/preprod-run.md): a full cycle run from the
  command line on 2026-12-11 (assign, register two visits, approve one, reject
  the other), and the reclaims after the deadline.
- [`docs/preprod-attacks.md`](docs/preprod-attacks.md): six cheating
  transactions, built by hand and sent without local evaluation, all refused
  by the validator on preprod, plus the honest cycle around them that
  confirmed.
- Transactions made from the web app with Lace on 2026-12-12:

| Step | Transaction |
|---|---|
| Assign | [`555a4431f560342667702c5a4f39636d0672c1ca3f0f5848368e856bf5e94424`](https://preprod.cardanoscan.io/transaction/555a4431f560342667702c5a4f39636d0672c1ca3f0f5848368e856bf5e94424) |
| Register | [`b708224ebe7f28935c7400282c9a9ad0bc70de40eb1a25ec31fcc69d6026faa1`](https://preprod.cardanoscan.io/transaction/b708224ebe7f28935c7400282c9a9ad0bc70de40eb1a25ec31fcc69d6026faa1) |
| Approve | [`1f7bbdc96c290603ff1b8c23fea2578b4025865e09df42460933f1baf34ec5a4`](https://preprod.cardanoscan.io/transaction/1f7bbdc96c290603ff1b8c23fea2578b4025865e09df42460933f1baf34ec5a4) |
| Reject | [`519707a32adc7313b1a6fdc28aee395e3ee35d06e8070a9187ea3e3a2a46dab9`](https://preprod.cardanoscan.io/transaction/519707a32adc7313b1a6fdc28aee395e3ee35d06e8070a9187ea3e3a2a46dab9) |

## Running it

### Try the live demo with Lace

1. In [Lace](https://www.lace.io), switch the network to **Preprod**. Get test
   ADA for one account from the
   [preprod faucet](https://docs.cardano.org/cardano-testnets/tools/faucet).
   Send a few tADA to two more accounts: every account that signs needs a UTxO
   of at least 2 tADA for collateral, and the worker also needs about 1.5 tADA
   for the visit's deposit.
2. Open <https://kmproof.vercel.app> and connect the first account. As
   **funder**, assign an allowance: paste the second account's address as the
   worker, and the third account's address as a destination's verifier.
3. Connect as the **worker** and register a visit. Then connect as the
   **verifier** and approve or reject it. Lace shows a site one account only:
   to switch, revoke the site in Lace → Settings → Authorized DApps and
   connect again, or use another browser profile.
4. Each action shows its amounts and fee before you sign, and then its
   transaction on Cardanoscan. After the deadline, the funder can reclaim
   what is left.

### Run it locally

**Requirements:**
- Node.js 22 or later.
- [`just`](https://just.systems).
- [Aiken](https://aiken-lang.org) v1.1.24. The version is pinned in
  `on-chain/aiken.toml`; another version compiles another script, and so
  another address.
- For the devnet integration test only:
  [Yaci DevKit](https://devkit.yaci.xyz) (`npm install -g @bloxbean/yaci-devkit`).
  Without it, that step is skipped.

```bash
just build      # on-chain (writes blueprint/plutus.json), off-chain, frontend
just test       # every component's tests, then the devnet integration test
just frontend   # builds, then serves the app on http://127.0.0.1:3000 (preprod)
```

`just test` ends with the integration test on a local Yaci devnet. The
**first run downloads about 720 MB** of devnet components, and the
integration test takes **about 10 minutes**. `just build` and `just test` need
no keys and no network.

**Environment variables.** Only the names are listed here. Values go in
git-ignored `.env.local` files, never in the committed root `.env`.

| File | Variables | Used by |
|---|---|---|
| `frontend/.env.local` (copy `frontend/.env.example`) | `CHAIN_PROVIDER` (`demeter` or `blockfrost`), then `DEMETER_API_KEY` or `BLOCKFROST_PROJECT_ID` for preprod; `KMPROOF_EXPECTED_ADDRESS` (public, preset) | `just frontend` |
| `off-chain/.env.local` (copy `off-chain/.env.example`) | `DEMETER_API_KEY`, `MNEMONIC` | the command-line scripts only: Settings and pause, preprod runs |
| `.env` (committed, no secrets) | `CARDANO_NETWORK=preprod`; `INDEXER_URL` and the other connection variables, written by the devnet while it runs | every component |

**Hosted on Vercel.** Project settings:
- **Framework:** Next.js.
- **Root Directory:** `frontend`, with files outside it included in the
  build (the default).
- **Build Command:** `sh scripts/vercel-build.sh`. It downloads Aiken v1.1.24
  (checksum verified), builds the blueprint and the off-chain library, then
  the app.
- **Environment variables:** the same as `frontend/.env.local`.

**Lace.** Switch Lace to **Preprod**. For a demo with one seed, use accounts 0,
1 and 2 as funder, worker and verifier. **Lace authorizes one account per
site**, so switching accounts in Lace does not change the account that a
connected site sees. To act in a second role locally, open the app at its
other address: `http://localhost:3000` and `http://127.0.0.1:3000` are
different sites to Lace. On the deployed site, revoke it in Lace → Settings →
Authorized DApps and connect again, or use another browser profile. The app
shows the advice that fits where it is served.

In the app, every action is shown for review (amounts and fee) before the
wallet signs it. After signing, the app shows the transaction hash with its
Cardanoscan link. Script transactions need collateral. If the wallet has none
set, the app picks an ADA-only UTxO of at least 2 tADA from the account.

**Other commands**, run from `off-chain/`:

| Command | What it does |
|---|---|
| `just settings-init` | Launch a Settings instance. |
| `just pause` / `just unpause` | Change the pause flag. Each takes two transactions, about 3 minutes apart. |
| `just preprod-smoke` | Re-run the evidence cycle on preprod. Sends real transactions; `--plan` only reads the chain. |
| `just preprod-attack` | Re-run the attacks on preprod. Sends real transactions; `--plan` only reads the chain. |

## Repository and tests

```
kmproof/
├── on-chain/     Aiken: validators/kmproof.ak, lib/kmproof/ (types, checks, fixtures)
├── off-chain/    MeshJS library: KmProofContract (src/contract.ts), datum encoding,
│                 Settings, command-line tools, preprod scripts
├── frontend/     Next.js app (preprod, CIP-30 wallet, server-side provider proxy)
├── devnet/       Yaci DevKit: local devnet and integration smoke test
├── blueprint/    CIP-57 blueprint (plutus.json, written by the on-chain build)
├── spec/         Protocol specification (kmproof.md)
├── docs/         Evidence from preprod
├── SECURITY.md   Threat model, rules, attacks, known limits
└── Justfile      build / test / clean / frontend
```

The components talk only through `blueprint/plutus.json` and the root `.env`.
The one exception is the frontend: it imports `KmProofContract` from
`off-chain/` instead of duplicating the transaction builders.

| Component | Tests |
|---|---|
| on-chain | 73 Aiken tests:<br>• 15 that must succeed: one happy path per redeemer, plus edge cases<br>• 56 that must fail: the attacks T1–T19 of the spec, plus late reject<br>• 2 fixture consistency checks |
| off-chain | 33 unit tests: 27 for the contract and datums, 6 for Settings |
| off-chain on devnet | 5 integration tests: approve cycle, two visits, reject cycle, paused, reclaim after deadline. They run with `just test`. |
| devnet | 1 smoke test: the chain is advancing, the faucet works, the blueprint loads |
| frontend | 46 unit tests in 9 files: proxy allowlist and rate limit, roles, formatting, collateral, errors, transaction review, keys, local or deployed site |

## Origin

The idea comes from the author's university final project: a permissioned
Hyperledger Besu prototype for supervisors who visit schools. This
implementation was written from scratch after the hackathon kickoff. It reuses
no code from that project. The project skeleton (Justfiles, devnet wiring)
was generated with [cardano-init](https://github.com/input-output-hk/cardano-init).

## Team

Ramón Diego A. Benitez.

Claude Code was used as a development assistant.
