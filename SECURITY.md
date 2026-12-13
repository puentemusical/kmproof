# Security

KmProof is a hackathon prototype. It is deployed on the **preprod testnet
only**, with its web app at <https://kmproof.vercel.app>, and has not been
audited. The full protocol is in
[`spec/kmproof.md`](spec/kmproof.md).

## Threat model

| Actor | Trusted for | What the validator stops |
|---|---|---|
| Funder | Setting true distances and choosing honest verifiers. The chain cannot check either. | Taking funds back before the deadline; changing the terms of an allowance once it is locked. |
| Worker | Nothing | Choosing the km; registering more km than are left; registering outside the period; approving their own visit; changing the continuing allowance. |
| Verifier | Confirming that the visit to their own destination happened | Approving another destination's visit; paying someone other than the worker; approving or rejecting after the deadline. |
| Admin (Settings owner) | Pausing in an emergency | Moving funds; blocking Reject or Reclaim. |
| Anyone else | Nothing | Spending any KmProof UTxO. They can still *create* UTxOs at the address (see [Known limits](#known-limits)). |
| Chain provider (Demeter or Blockfrost) | Serving correct chain data to the app | It never holds a key; every transaction is signed in the user's wallet. |

No server holds a wallet key. The provider key lives only on the app's server.

## On-chain rules

One spending validator, `kmproof`, guards both datums: `Allowance` and
`Visit`. The validator is compiled without traces.

| Rule | Applies to | Checks |
|---|---|---|
| G1 | every spend | Exactly one script input, counted by payment credential. This stops double satisfaction. |
| G2 | every spend | The redeemer matches the datum variant. |
| G3 | every spend | Only Register and Approve read Settings. Reject and Reclaim work while paused, and even without Settings. |
| R1 | Register | Signed by the worker. |
| R2 | Register | Settings is a reference input and is not paused. |
| R3 | Register | The destination is in the allowance; its km and verifier come from there. km > 0 and rate > 0. |
| R4 | Register | km ≤ km_available. |
| R5 | Register | Inside the period, with finite bounds. |
| R6 | Register | Exactly two script outputs, at the same full address as the input. |
| R7 | Register | The continuing allowance has the same datum, except km_available − km, and keeps its value less km × rate. |
| R8 | Register | The visit datum is derived from the allowance, with amount = km × rate, and the visit holds amount + deposit. |
| R9 | Register | No other tokens in the script outputs. |
| A1 | Approve | Signed by the visit's verifier. |
| A2 | Approve | Not paused. |
| A3 | Approve | Before the deadline (upper bound). |
| A4 | Approve | The worker's key is paid at least amount + deposit. |
| J1 | Reject | Signed by the visit's verifier. |
| J2 | Reject | Before the deadline (upper bound). |
| J3 | Reject | The funder gets back the amount and the worker gets back the deposit. If funder = worker, that key gets both. |
| C1 | Reclaim | Signed by the funder. |
| C2 | Reclaim | After the deadline (lower bound > deadline). |
| C3 | Reclaim | On a visit, the worker gets back the deposit. |

Payments are checked by summing lovelace per payment key, never per output,
so one output cannot satisfy two rules at once.

## Tests

**On-chain attack tests.** `on-chain/validators/kmproof.ak` has 56 tests that
must fail. They cover the attacks T1–T19 of the spec, plus Reject after the
deadline. Next to them are 15 tests that must succeed, so that each attack
changes one thing in an otherwise valid transaction. Run them with
`just test-on-chain`.

**Mutation testing.** During development, each rule from G1 to C3 was
disabled in turn, in a scratch copy of the validator, and the suite was re-run.
For every rule, at least one attack test then failed. This exercise found one
test, T8, that failed for the wrong reason: a value check failed instead of
the `amount` check. It was fixed in commit `080a71f`. Mutation testing is not
automated and is not part of `just test`.

**Devnet.** The off-chain integration test runs approve, reject, two visits,
paused, and reclaim after the deadline on a local Yaci devnet, with one
wallet per actor (`just test`).

## Attacks on preprod

Six cheating transactions were built by hand, skipping every check in the app
and the library. They were sent to a preprod node without local evaluation.
Details, hashes and the honest cycle around them are in
[`docs/preprod-attacks.md`](docs/preprod-attacks.md).

| # | Attack | Rule | Result |
|---|---|---|---|
| a | Worker approves their own visit | A1 | Refused |
| b | Verifier approves, but sends the payment to itself | A4 | Refused |
| c1 | Worker registers 12 km with only 3 km left | R4 | Refused |
| c2 | Worker registers a visit with 10× the km and the amount in its datum | R8 | Refused |
| d | Funder reclaims before the deadline | C2 | Refused |
| e | Verifier approves two visits in one transaction and pays the worker once | G1 | Refused |

In every case:
- The node reported a script failure (phase 2), not a malformed transaction.
- The transaction is not on chain.
- The collateral UTxO stayed unspent.

## Off-chain measures

- **The provider key stays on the server.** The key lives in server
  environment variables only (`frontend/.env.local`, or the hosting
  provider's settings). The browser talks only to the app's `/api/chain`
  route, which adds the key on the server and enforces the following
  (`frontend/src/server/`, unit-tested):
  - It forwards only the Blockfrost endpoints and methods the app calls:
    five GET paths and `POST tx/submit`, with pagination parameters only.
  - It passes on no client headers or cookies, and removes provider URLs and
    the key from responses and logs.
  - It answers only the hosts the app is served at: loopback, the Vercel
    deployment's own hosts (such as `kmproof.vercel.app`), and
    `KMPROOF_ALLOWED_HOSTS`.
  - It refuses browser requests from another site (`Sec-Fetch-Site`), and any
    POST whose `Origin` is not the app's.
  - It allows at most 600 reads and 10 submits per minute per client IP. The
    counts are kept per server instance.
  - A submit body is capped at 32 KiB, and the proxy stops reading past it.

  Locally, `just frontend` listens on `127.0.0.1` only.
- **Server code cannot reach the browser.** Code in `frontend/src/server/` is
  marked `server-only`, so importing it from browser code fails the build.
- **`check-bundle`.** After every frontend build,
  `frontend/scripts/check-bundle.mjs` fails if the key or the provider
  hostname appears in the browser bundle (`.next/static`).
- **`just check-secrets`.** It runs before `just build` and `just frontend`,
  and fails if:
  - a committed env file gives a key or `MNEMONIC` a value;
  - git tracks an `.env.local`;
  - a `NEXT_PUBLIC_` variable names a key.
- **Redaction in scripts.** Before printing an error, the preprod scripts
  (`preprod-smoke.ts`, `preprod-attack.ts`) remove from it:
  - the provider URL and the API key;
  - the whole mnemonic, and any run of three or more of its words.

  Single ordinary words are left alone, so the output does not reveal which
  words are in the seed.
- **Untrusted UTxOs are hidden.** The app shows only visits created by a
  Register transaction, and hides allowances whose datum or value is
  inconsistent.

## Known limits

- **Oracle.** The chain cannot prove that a distance is true, or that a visit
  happened. The funder sets the distance, and payment needs a third party's
  approval.
- **Worker–verifier collusion.** If they collude, the chain cannot tell.
  Mitigations happen outside the chain: audits and rotating verifiers.
- **Unchecked creation.** A spending validator runs only when a UTxO is spent,
  and nothing is minted, so nothing checks a datum when it is locked. Anyone
  can lock a malformed allowance, or a visit that never went through Register.
  Only the creator's own funds are at stake, but such UTxOs can mislead an
  interface. The web app filters them out; the off-chain `listUtxos` listing
  does not. An authentication token would close this gap on-chain.
- **A pause longer than the deadline.** Pending visits can then no longer be
  approved. The verifier can still reject before the deadline, and the funder
  can reclaim after it. The worker always gets the deposit back, but is not
  paid for those visits.
- **Settings closed.** If the admin closes the Settings instance, Register and
  Approve stop working for good. Reject and Reclaim still work, so no funds
  are locked.
- **Excess value.** Any lovelace in a spent UTxO above what the rules require
  goes to whoever builds the transaction. The off-chain builders lock exact
  amounts.
- **Dependencies.** The contracts-library (Settings) is pre-release and not
  audited. Its versions are pinned.

## Reporting a vulnerability

Please report it privately through GitHub's **Report a vulnerability** form,
in the repository's Security tab, and not in a public issue. Include the
rule or component involved, and a transaction or test that shows the
problem. Only testnet funds are involved.
