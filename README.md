# kmproof

**Verifiable field-work reimbursements on Cardano.** A funder locks a period
allowance for a worker; each visit the worker registers is paid only when the
verifier at the destination co-signs it. The full protocol (actors, datums,
rules, attacks, known limits) is in [`spec/kmproof.md`](spec/kmproof.md).

| Transaction | Who signs | What happens |
|---|---|---|
| Assign allowance | Funder | Locks `km_total * rate` (plus a min-ADA reserve) with the destinations, their distance and their verifier. |
| Register visit | Worker | Splits the allowance: the rest continues, a `Visit` reserves `km * rate` plus the worker's min-ADA deposit. The km come from the allowance, never from the worker. |
| Approve | Verifier | Pays the trip and the deposit to the worker. |
| Reject | Verifier | Returns the trip to the funder and the deposit to the worker. |
| Reclaim | Funder | After the deadline, takes back what is left (a visit's deposit still goes to the worker). |

Generated with [cardano-init](https://github.com/input-output-hk/cardano-init);
the generated gift-card example has been replaced by KmProof.

**Try it:** `just frontend` serves the web app against preprod on
<http://127.0.0.1:3000> (see [Frontend](#frontend-nextjs)). Evidence of a real
cycle on preprod, with every transaction linked: [`docs/preprod-run.md`](docs/preprod-run.md).

## Architecture

```
kmproof/
├── Justfile                    # Task orchestration
├── AGENTS.md                   # Guidance for AI coding agents (CLAUDE.md imports it)
├── on-chain/                   # Aiken
├── off-chain/                  # MeshJS (TypeScript)
├── devnet/                     # Yaci DevKit (TypeScript)
├── frontend/                   # Next.js web app (TypeScript), against preprod
├── blueprint/                  # CIP-57 Plutus blueprint (drop or build plutus.json here)
├── spec/                       # Protocol specification (plain Markdown)
└── README.md
```

## Quick Start

```bash
just build    # Build all components (on-chain first, so the blueprint exists)
just test     # Build the blueprint, then run every component's tests in order
just clean    # Remove build artifacts
```

## Development

`build`, `test`, and `clean` run from the top level. Some components also expose a long-running `dev` — a watch mode, a local devnet, or a REPL. Not every component has one (it's optional), so check with `just -f <dir>/Justfile --list` and run it directly, e.g. `just -f <dir>/Justfile dev`.

When a component provisions a local devnet, its `dev` writes the connection details into `.env` and the off-chain component connects to it automatically; with no local devnet it falls back to Demeter's Blockfrost-compatible API (needs `DEMETER_API_KEY`). You never wire this by hand — it follows the presence of `INDEXER_URL` in `.env`.

## On-chain: Aiken

The `on-chain/` directory contains the `kmproof` spending validator
(`validators/kmproof.ak`), its types and checks (`lib/kmproof/`), and its tests:
a happy path per redeemer plus the attacks T1-T19 from the spec.

```bash
just build-on-chain
just test-on-chain
```

## Off-chain: MeshJS

The `off-chain/` directory is an importable TypeScript library:
`KmProofContract` (`src/contract.ts`) builds every transaction in the table
above, and `src/datum.ts` encodes the datums and redeemers. Its integration
test (`src/contract.integration.test.ts`) runs the approve, reject, two-visit,
paused and reclaim-after-deadline cycles on a local devnet, one wallet per actor.

```bash
just build-off-chain
just test-off-chain
```

## contracts-library (beta)

An **admin** can pause KmProof through a **Settings** instance from IOG's [contracts-library](https://github.com/input-output-hk/contracts-library): while its `pause_protocol` flag is `true`, visits cannot be registered or approved. Rejecting and reclaiming never read Settings, so a pause can never lock funds. The `kmproof` validator takes the Settings NFT as parameters, so its script address is bound to one Settings instance. The Settings validator ships precompiled in `@contracts-library/meshjs`, so it isn't in `blueprint/plutus.json`. Drive it from the off-chain component:

```bash
just -f off-chain/Justfile settings-init          # launch Settings (unpaused); saves settings.json
just -f off-chain/Justfile pause                  # register and approve now fail
just -f off-chain/Justfile unpause
just -f off-chain/Justfile dev                    # status: blueprint, kmproof address, pause flag
```

Each Settings change takes two transactions (propose, then apply once the
proposal's validity window has closed, about 3 minutes).

The library is pre-release and not audited: its behavior and script hashes may change between v0.x versions.

## Frontend: Next.js

`frontend/` is the KmProof web app: connect a CIP-30 wallet (Lace), and the app
detects your role from the allowances and visits on chain that name your key.

- **Funder:** assign an allowance (worker, destinations with their round-trip
  km and verifier, rate, period), follow allowances and visits, reclaim after
  the deadline.
- **Worker:** see your allowances, register a visit by choosing a destination,
  follow your visits and history.
- **Verifier:** decide the visits to your destinations: Approve and Reject,
  side by side, with the same weight.

Every action is built first and reviewed (exact amounts and fee) before the
wallet signs; after it, the app shows the transaction hash with its
[Cardanoscan](https://preprod.cardanoscan.io) link. The protocol's pause state
(Settings) is always visible, and the actions a pause disables are greyed out.

### Run it

Needs Node 22, [`just`](https://just.systems) and [Aiken](https://aiken-lang.org)
(the validator is compiled from source; the app checks that the address it
computes matches the deployed one), plus a preprod provider key:

```bash
cp frontend/.env.example frontend/.env.local
# set DEMETER_API_KEY (Demeter, preprod), or CHAIN_PROVIDER=blockfrost and
# BLOCKFROST_PROJECT_ID (Blockfrost, preprod)
just frontend        # builds everything, then serves http://127.0.0.1:3000
```

In Lace, switch to **Preprod**. For a demo with one seed, use accounts 0, 1
and 2 as funder, worker and verifier. **Lace authorizes one account per site**,
so switching accounts in Lace does not change the account a connected site
sees. To act in another role, open the app at its other address
(<http://localhost:3000> and <http://127.0.0.1:3000> are different sites to
Lace), or revoke the site in Lace → Settings → Authorized DApps and connect
again.

**Payments land where the wallet shows them.** Approve, Reject and Reclaim pay
the worker and the funder at the full address (stake key included) they used
on chain: the worker's, from the inputs of the RegisterVisit that created the
visit; the funder's, from the inputs of the Assign at the start of the
allowance's chain (`KmProofContract.payoutAddressOf`). The validator checks
payment keys only, so any address of the key is valid, but Lace does not show
enterprise addresses (key only), the fallback when no address is found.

**Collateral needs no wallet setting.** Registering, approving, rejecting and
reclaiming run the script, so they put up collateral. The app uses the
wallet's own collateral when it has one (CIP-30 `getCollateral`); otherwise it
picks a UTxO of the account that holds only ADA and at least 2 tADA, with a
collateral return, so only about 0.5 tADA is at stake, and only if a script
failed (the builder evaluates them before signing). That UTxO is kept out of
the transaction's inputs when the others can pay, so the same one serves
every operation. The account card shows which UTxO; if there is none, the app
says so: send 2 tADA or more to that account (`frontend/src/lib/collateral.ts`;
off-chain, `BuildOptions.collateral`).

### How the key stays on the server

The browser never talks to the provider. Mesh's `BlockfrostProvider` in the
browser points at the app's own `/api/chain` route; that route
(`frontend/src/app/api/chain/[...path]/route.ts`) adds the key from
`frontend/.env.local` on the server and forwards the request. It forwards only
the Blockfrost endpoints the builders use (an allowlist, unit-tested), passes no
client header or cookie on, strips provider URLs from errors, answers only
loopback hosts and same-origin posts, and the server listens on `127.0.0.1`
only. `frontend/src/server/` is `server-only`, so importing it from browser code
fails the build; after every build, `scripts/check-bundle.mjs` fails if the key
or the Demeter hostname appears in `.next/static`. No variable uses the
`NEXT_PUBLIC_` prefix, and `just check-secrets` fails if one names a key.

The transaction builders are not duplicated: the app imports
`KmProofContract` from the off-chain library (`kmproof-off-chain`, a `file:`
dependency on `off-chain/`), and signs with the CIP-30 wallet directly. All UI
text lives in one file, [`frontend/src/i18n/en.ts`](frontend/src/i18n/en.ts),
ready for more languages.

## Devnet: Yaci DevKit

The `devnet/` directory runs a local throwaway chain via Yaci DevKit. `just test-integration` spins it up, runs a smoke test and the off-chain KmProof integration test against it, and tears it down (the first run downloads ~720 MB of devnet components); `just -f devnet/Justfile dev` starts a persistent devnet that off-chain components connect to automatically (via `.env`).

```bash
just test-integration
```

## Network

The active network is controlled by a single variable — `CARDANO_NETWORK` in [`.env`](.env) — which every component reads at runtime. This project targets **preprod**:

```bash
CARDANO_NETWORK=preprod
```
To target a different network, edit that one line to `preview`, `preprod`, or `mainnet` and re-run your component's `just` task. A Settings deployment (`off-chain/settings.json`) belongs to one network: after switching, launch a new one with `just -f off-chain/Justfile settings-init`.

### Secrets

The root `.env` is **committed** (it is the shared connection seam), so it must never hold a secret. Public networks need a [Demeter](https://demeter.run) API key for that network (`DEMETER_API_KEY`), and the CLI needs a wallet mnemonic (`MNEMONIC`). Put both in **`off-chain/.env.local`**, which is gitignored:

```bash
cp off-chain/.env.example off-chain/.env.local   # then fill in DEMETER_API_KEY and MNEMONIC
```

The web app needs only a provider key, in **`frontend/.env.local`** (also gitignored, see [Frontend](#frontend-nextjs)); it never needs a mnemonic: the wallet signs.

Exported environment variables work too, and take precedence over every file. `just build` (and `just frontend`) refuses to run if the root `.env` or an `.env.example` gives `DEMETER_API_KEY`, `BLOCKFROST_PROJECT_ID` or `MNEMONIC` a value, if git tracks an `.env.local`, or if a `NEXT_PUBLIC_` variable names a key (`just check-secrets`). Neither is needed by `just build` or `just test`: the unit tests need no network, and the integration test runs on the local devnet. Demeter's key travels in the API's hostname, so check logs and error messages for it before sharing them. While a local devnet has written `INDEXER_URL` into `.env`, the devnet is used instead of Demeter; `just -f devnet/Justfile clean` blanks it.
