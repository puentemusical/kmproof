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

- The Settings instance identifier, the same way the gift-card `redeem`
  validator references Settings.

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

**Rules: all redeemers**

- G1. Exactly one input from the `kmproof` script address in the transaction
  (prevents double satisfaction).
- G2. The redeemer matches the datum variant: `RegisterVisit` only on
  `Allowance`; `Approve` and `Reject` only on `Visit`; `Reclaim` on either.

**Rules: `RegisterVisit { destination_id }` on an `Allowance`**

- R1. Signed by `worker`.
- R2. Settings is read as a reference input and `pause_protocol` is `False`.
- R3. `destination_id` is in `destinations`; `km` and `verifier` are taken
  from that entry.
- R4. `km <= km_available`.
- R5. Inside the period: `start <= lower bound` and `upper bound <= deadline`.
- R6. Continuing output: exactly one output to the same address with an inline
  `Allowance` datum equal to the input datum except
  `km_available' = km_available - km`, and lovelace of at least the input value
  minus `km * rate`.
- R7. Visit output: exactly one output to the same address with an inline
  `Visit { funder, worker, destination_id, verifier, km, amount = km * rate,
  deposit, deadline }`, `deposit >= 0`, and lovelace of at least
  `amount + deposit`.
- R8. No other tokens in the script outputs (prevents token dust).

**Rules: `Approve` on a `Visit`**

- A1. Signed by `verifier`.
- A2. Settings `pause_protocol` is `False`.
- A3. `upper bound <= deadline`.
- A4. An output to the `worker` key address with at least `amount + deposit`
  lovelace.

**Rules: `Reject` on a `Visit`** (never paused)

- J1. Signed by `verifier`.
- J2. `upper bound <= deadline`.
- J3. An output to the `funder` with at least `amount` lovelace and an output
  to the `worker` with at least `deposit` lovelace.

**Rules: `Reclaim` on an `Allowance` or a `Visit`** (never paused)

- C1. Signed by `funder`.
- C2. `lower bound > deadline`.
- C3. On a `Visit`: an output to the `worker` with at least `deposit` lovelace.

## Transactions

| Transaction | Inputs | Outputs | Signers |
|---|---|---|---|
| Assign allowance | Funder wallet UTxOs | `Allowance` at `kmproof` | Funder |
| Register visit | `Allowance`, Settings (reference), worker UTxOs | `Allowance'`, `Visit` | Worker |
| Approve | `Visit`, Settings (reference) | Payment to worker | Verifier |
| Reject | `Visit` | Amount to funder, deposit to worker | Verifier |
| Reclaim | `Allowance` or `Visit` | Funds to funder (deposit to worker) | Funder |

Validity intervals: "before the deadline" checks use the upper bound; "after
the deadline" checks use the lower bound. Off-chain builders set short ranges.

## Invariants

1. Funds leave the script only with the signature required by the redeemer.
2. A worker is paid only for a visit approved by that destination's verifier.
3. The distance of a visit always comes from the allowance set by the funder.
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

## Tests (own validator tests)

Happy path per redeemer, plus attacks that must fail:

| # | Attack |
|---|---|
| T1 | Register without the worker's signature |
| T2 | Register a destination not in the allowance |
| T3 | Register more km than available |
| T4 | Register before `start` or after `deadline` |
| T5 | Register or approve while paused |
| T6 | Continuing allowance with an altered datum (worker, rate, destinations, km) |
| T7 | Continuing allowance with less value than allowed, or to another address |
| T8 | Visit with `amount` lower than `km * rate` |
| T9 | Approve or reject with a key that is not the verifier |
| T10 | Approve paying less than due, or to another address |
| T11 | Approve after the deadline |
| T12 | Reclaim before the deadline or without the funder's signature |
| T13 | Reject or reclaim without returning the worker's deposit |
| T14 | Two script inputs in one transaction (double satisfaction) |
| T15 | Redeemer that does not match the datum variant |
| T16 | Foreign token added to a script output |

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
