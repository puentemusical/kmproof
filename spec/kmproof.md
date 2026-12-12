# KmProof protocol

> Verifiable field-work reimbursements. A funder locks a period budget for a
> worker; each visit is paid only when the on-site verifier co-signs it.

## Overview

Organizations with field staff (NGOs, public programs, companies with field
technicians) reimburse travel based on self-reported claims that nobody can
verify. KmProof turns each reimbursement into an escrowed payment that is
released only when an independent verifier at the destination signs.

1. A **funder** locks a period **allowance** for a **worker**, together with
   the list of destinations, their round-trip distance and their verifier.
2. The **worker** registers a visit. The allowance is split: the remaining
   allowance continues, and a **visit** output reserves the amount for that
   trip. The distance comes from the allowance, never from the worker.
3. The destination's **verifier** approves (the worker is paid) or rejects
   (the amount returns to the funder).
4. After the deadline, the funder reclaims whatever is left.

An **admin** can **pause** the protocol through a Settings instance of the
[contracts-library](https://github.com/input-output-hk/contracts-library)
(beta), the same mechanism the generated gift-card example uses. While
`pause_protocol` is `True`, visits cannot be registered or approved. Rejecting
and reclaiming are never paused, so a pause can never lock funds.

Origin: the idea comes from the author's university thesis (a permissioned
Hyperledger Besu prototype for school supervisors in Misiones, Argentina). No
code from that work is reused; this protocol was designed and built for this
hackathon.

## Actors

| Actor    | Role |
|----------|------|
| Funder   | Locks the allowance, defines destinations and verifiers, reclaims after the deadline. |
| Worker   | Registers visits and receives payment for approved ones. |
| Verifier | One per destination. Approves or rejects the visits to that destination. |
| Admin    | Owns the Settings instance: launches it and proposes/applies `pause_protocol`. |

Every actor signs with their own wallet (CIP-30). No keys are held by a server.

## Assets

- **Allowance value**: lovelace locked at the `kmproof` script address, equal
  to `km_total * rate` plus a min-ADA reserve.
- **Visit value**: lovelace reserved for one trip (`km * rate`) plus the
  worker's min-ADA `deposit`, locked at the same address.
- No tokens are minted in the MVP (no policy IDs). A KM token is an optional
  extension (see Extensions).

## Validators

### `kmproof` (spending validator)

**Parameters**

- `settings_policy: PolicyId`: the policy id of the Settings NFT.
- `settings_token_name: AssetName`: the asset name of the Settings NFT.

These are the same two parameters the gift-card `redeem` validator uses to
reference Settings. Which Settings instance counts is fixed by them, never by
a datum or redeemer. Consequence: the `kmproof` script address is bound to
one Settings instance. All allowances and visits of that instance share one
address; launching a new Settings instance (for example after a devnet reset)
gives a new address.

**Datum** (inline)

```
Destination {
  id: ByteArray,                 -- e.g. a school code
  km_round_trip: Int,            -- > 0
  verifier: VerificationKeyHash,
}

Datum =
  Allowance {
    funder: VerificationKeyHash,
    worker: VerificationKeyHash,
    destinations: List<Destination>,   -- non-empty, unique ids
    km_total: Int,
    km_available: Int,                 -- 0 <= km_available <= km_total
    rate: Int,                         -- lovelace per km, > 0
    start: Int,                        -- POSIX ms
    deadline: Int,                     -- POSIX ms, > start
  }
  Visit {
    funder: VerificationKeyHash,
    worker: VerificationKeyHash,
    destination_id: ByteArray,
    verifier: VerificationKeyHash,
    km: Int,
    amount: Int,                       -- km * rate
    deposit: Int,                      -- >= 0, returned to the worker
    deadline: Int,
  }
```

**Redeemer**

```
Redeemer =
  RegisterVisit { destination_id: ByteArray }
  Approve
  Reject
  Reclaim
```

**Definitions used by the rules**

- *Script input / script output*: an input or output whose address has the
  `kmproof` script hash as its **payment credential**, whatever its stake
  credential.
- *Lovelace paid to a key `k`*: the sum of the lovelace of all outputs whose
  payment credential is `VerificationKey(k)`, whatever their stake credential.
  Rules that pay several parties compare these sums, never single outputs, so
  one output cannot satisfy two payment rules at once.
- *Lower bound / upper bound*: the bounds of the transaction's validity range.
  They must be **finite**; a rule that reads an open (infinite) bound fails.
  The bound's value is used as-is, whether it is inclusive or exclusive.

**Rules: all redeemers**

- G1. Exactly one script input in the transaction, counted by payment
  credential (prevents double satisfaction, including through an input at the
  same script with a different stake credential). Consequence: each
  transaction spends one `kmproof` UTxO; a funder reclaims several UTxOs with
  one transaction each.
- G2. The redeemer matches the datum variant: `RegisterVisit` only on
  `Allowance`; `Approve` and `Reject` only on `Visit`; `Reclaim` on either.
- G3. Only `RegisterVisit` and `Approve` read Settings. `Reject` and `Reclaim`
  do not require the Settings reference input and ignore it if present, so
  they work while paused and even if the Settings instance no longer exists.

**Rules: `RegisterVisit { destination_id }` on an `Allowance`**

- R1. Signed by `worker`.
- R2. Settings is read as a reference input and `pause_protocol` is `False`.
- R3. `destination_id` is in `destinations`; `km` and `verifier` are taken
  from that entry (the first one, if ids repeat). `km > 0` and `rate > 0`:
  the datum is not validated when the allowance is created (see Known limits),
  so the validator re-checks the values it relies on.
- R4. `km <= km_available`.
- R5. Inside the period: `start <= lower bound` and `upper bound <= deadline`.
- R6. Exactly two script outputs, both at the **same full address** as the
  spent input (same payment and stake credential): the continuing allowance
  (R7) and the visit (R8). No third script output.
- R7. Continuing output: one of them has an inline `Allowance` datum equal to
  the input datum except `km_available' = km_available - km`, and lovelace of
  at least the input lovelace minus `km * rate`.
- R8. Visit output: the other has an inline
  `Visit { funder, worker, destination_id, verifier, km, amount = km * rate,
  deposit, deadline }`, `deposit >= 0`, and lovelace of at least
  `amount + deposit`.
- R9. No other tokens in the script outputs (prevents token dust).

**Rules: `Approve` on a `Visit`**

- A1. Signed by `verifier`.
- A2. Settings `pause_protocol` is `False`.
- A3. `upper bound <= deadline`.
- A4. Lovelace paid to `worker` is at least `amount + deposit`.

**Rules: `Reject` on a `Visit`** (never paused)

- J1. Signed by `verifier`.
- J2. `upper bound <= deadline`.
- J3. If `funder != worker`: lovelace paid to `funder` is at least `amount`
  and lovelace paid to `worker` is at least `deposit`. If `funder == worker`:
  lovelace paid to that key is at least `amount + deposit`.

**Rules: `Reclaim` on an `Allowance` or a `Visit`** (never paused)

- C1. Signed by `funder`.
- C2. `lower bound > deadline`.
- C3. On a `Visit`: lovelace paid to `worker` is at least `deposit`.

Any lovelace in a spent UTxO above what these rules require (for example a
visit locked with more than `amount + deposit`) goes wherever the transaction
builder sends it; see Known limits.

## Transactions

| Transaction | Inputs | Outputs | Signers |
|---|---|---|---|
| Assign allowance | Funder wallet UTxOs | `Allowance` at `kmproof` | Funder |
| Register visit | `Allowance`, Settings (reference), worker UTxOs | `Allowance'`, `Visit` | Worker |
| Approve | `Visit`, Settings (reference) | Payment to worker | Verifier |
| Reject | `Visit` | Amount to funder, deposit to worker | Verifier |
| Reclaim | `Allowance` or `Visit` | Funds to funder (deposit to worker) | Funder |

Validity intervals: "before the deadline" checks use the upper bound; "after
the deadline" checks use the lower bound. Bounds must be finite, so off-chain
builders always set both bounds on Register, Approve and Reject, and the lower
bound on Reclaim, and keep the ranges short.

Payout addresses (off-chain only; the validator does not change): since
payments are checked by payment credential, any address of the key is valid.
Builders pay the worker and the funder at the full address (with stake
credential) that key spent from on chain, so wallets that hide enterprise
addresses show the payment: the worker's from the inputs of the Register visit
that created the `Visit`, the funder's from the inputs of the Assign at the
start of the allowance's chain. When none is found, they pay the key's
enterprise address.

## Invariants

1. Funds leave the script only with the signature required by the redeemer.
2. A worker is paid only for a visit approved by that destination's verifier.
3. The distance of a registered visit always comes from the allowance set by
   the funder. (A `Visit` UTxO locked directly, without `RegisterVisit`, is
   not a registered visit; see Known limits.)
4. The allowance datum cannot change, except for `km_available` decreasing by
   the km of each registered visit.
5. After the deadline, every remaining output can be reclaimed: no funds are
   locked forever, and a pause cannot prevent it.
6. A worker's deposit always returns to the worker.
7. Each visit is a unique UTxO and can be consumed once.

## Known limits

- **Collusion:** if a verifier and a worker collude, the chain cannot detect it.
  Mitigation outside the chain: audits and rotating verifiers.
- **Oracle:** the chain cannot prove the distance is true; it is fixed by the
  party that pays, and payment requires a third-party approval.
- **Unchecked creation:** a spending validator runs only when a UTxO is spent,
  and the MVP mints no token, so nothing checks a datum when it is locked.
  Anyone can lock a malformed `Allowance` (e.g. `km_available > km_total`, or
  less lovelace than `km_total * rate`) or a `Visit` that never went through
  `RegisterVisit`. The creator locks their own funds, so nobody else loses
  money, but such UTxOs can mislead an interface. Mitigations: R3 re-checks
  `km > 0` and `rate > 0`; an authentication token (see E5) would close it
  on-chain. Interfaces should only show visits whose creating transaction
  spent an allowance. The web app (`frontend/src/lib/activity.ts`,
  `trustedUtxos`) applies this check, and hides allowances whose datum or value
  is inconsistent; the off-chain listing (`listUtxos`) does not: it lists every
  UTxO whose datum reads as a `Visit` (**pending** there).
- **Pause past the deadline:** if a pause lasts past the deadline, pending
  visits can no longer be approved. The verifier can still reject before the
  deadline, and the funder reclaims after it; the worker always gets the
  deposit back but is not paid for those visits.
- **Settings instance closed:** if the admin closes the Settings instance,
  visits can no longer be registered or approved, but rejecting and reclaiming
  still work (G3), so no funds are locked.
- **Excess value:** lovelace in a spent UTxO above what the rules require goes
  to whoever builds the transaction (the verifier on Approve and Reject, the
  funder on Reclaim). Off-chain builders lock exact amounts.

## Tests (own validator tests)

Happy path per redeemer, plus these cases that must pass:

- Reject and reclaim succeed while paused and without the Settings reference
  input (G3).

Attacks that must fail:

| # | Attack |
|---|---|
| T1 | Register without the worker's signature |
| T2 | Register a destination not in the allowance |
| T3 | Register more km than available |
| T4 | Register before `start` or after `deadline`, or with an open validity range |
| T5 | Register or approve while paused, or without the Settings reference input |
| T6 | Continuing allowance with an altered datum (worker, rate, destinations, km) |
| T7 | Continuing allowance with less value than allowed, to another address, or with another stake credential |
| T8 | Visit with `amount` lower than `km * rate` |
| T9 | Approve or reject with a key that is not the verifier |
| T10 | Approve paying less than due, or to another address |
| T11 | Approve after the deadline |
| T12 | Reclaim before the deadline or without the funder's signature |
| T13 | Reject or reclaim without returning the worker's deposit |
| T14 | Two script inputs in one transaction (double satisfaction), including one at the same script with another stake credential |
| T15 | Redeemer that does not match the datum variant |
| T16 | Foreign token added to a script output |
| T17 | Register on an allowance whose destination has `km_round_trip <= 0`, or whose `rate <= 0` |
| T18 | A third script output in a register transaction |
| T19 | Reject with `funder == worker` paying that key less than `amount + deposit` |
| J2 | Reject after the deadline (`reject_after_deadline_fails`) |

End-to-end on the devnet: approve cycle, reject cycle, reclaim after deadline,
two visits on the same allowance.

## Extensions (only after the MVP is complete)

- E1. Allocation calculator in the frontend (proportional vs equal-threshold
  criteria). Off-chain only.
- E2. Protocol fee on approved payments.
- E3. Payment in a test stablecoin instead of ADA.
- E4. Linear vesting of the allowance using the contracts-library vesting
  predicates.
- E5. KM native token, burned on consumption.

## Business model (summary)

B2B fraud-control and audit tool for field payments. The customer is the
funder. Revenue: SaaS subscription per organization, plus an on-chain protocol
fee (E2). Gap: Cardano's weakest DeFi categories include multisig and treasury,
where team payroll-like flows are underserved.
