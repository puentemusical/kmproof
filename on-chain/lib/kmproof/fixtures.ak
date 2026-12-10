//// Test fixtures for the `kmproof` validator: actors, an allowance, and one
//// VALID transaction per redeemer. Attack tests start from a valid
//// transaction and change exactly one thing, so a failing attack proves the
//// rule it targets and not a broken fixture.
////
//// Used by tests only; nothing here reaches the compiled validator.

use aiken/collection/list
use aiken/interval
use cardano/address.{Address}
use cardano/assets
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use helpers.{mock_output_reference, with_settings}
use kmproof/types.{Allowance, Datum, Destination, Visit}

// --- Actors -------------------------------------------------------------------

/// Hash of the `kmproof` script in these tests (any 28 bytes will do).
pub const script_hash =
  #"a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"

pub const funder = #"f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1"

pub const worker = #"b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1"

/// Verifier of `school_a`.
pub const verifier_a =
  #"c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"

/// Verifier of `school_b`.
pub const verifier_b =
  #"c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2c2"

/// A key with no role in the protocol (an attacker).
pub const stranger = #"e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1"

// --- Allowance terms ------------------------------------------------------------

pub const school_a = "SCH-001"

pub const school_a_km = 120

pub const school_b = "SCH-002"

pub const school_b_km = 80

/// Lovelace per km (0.1 ADA).
pub const rate = 100_000

pub const km_total = 500

/// Min-ADA reserve kept in the allowance on top of `km_total * rate`.
pub const reserve = 2_000_000

/// 2026-01-01T00:00:00Z, POSIX ms.
pub const start = 1_767_225_600_000

/// 30 days after `start`.
pub const deadline = 1_769_817_600_000

/// The worker's min-ADA deposit for a visit.
pub const deposit = 1_500_000

pub fn destinations() -> List<Destination> {
  [
    Destination {
      id: school_a,
      km_round_trip: school_a_km,
      verifier: verifier_a,
    },
    Destination {
      id: school_b,
      km_round_trip: school_b_km,
      verifier: verifier_b,
    },
  ]
}

/// A fresh allowance: nothing spent yet.
pub fn allowance() -> Datum {
  Allowance {
    funder,
    worker,
    destinations: destinations(),
    km_total,
    km_available: km_total,
    rate,
    start,
    deadline,
  }
}

/// Lovelace locked with a fresh allowance.
pub const allowance_lovelace = 52_000_000

// --- Building blocks ----------------------------------------------------------

/// The `kmproof` script address (no stake credential).
pub fn script_address() -> Address {
  address.from_script(script_hash)
}

/// A wallet address for `key` (no stake credential).
pub fn wallet_address(key: ByteArray) -> Address {
  address.from_verification_key(key)
}

/// An output at the script address with an inline datum and only lovelace.
pub fn script_output(datum: Datum, lovelace: Int) -> Output {
  Output {
    address: script_address(),
    value: assets.from_lovelace(lovelace),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

/// A plain payment to `key`.
pub fn wallet_output(key: ByteArray, lovelace: Int) -> Output {
  Output {
    address: wallet_address(key),
    value: assets.from_lovelace(lovelace),
    datum: NoDatum,
    reference_script: None,
  }
}

/// The reference of the script UTxO being spent in every fixture transaction.
pub fn own_ref() -> OutputReference {
  mock_output_reference(0)
}

/// A validity range starting one day into the period and lasting 10 minutes.
pub fn in_period() -> interval.Interval {
  let from = start + 86_400_000
  interval.between(from, from + 600_000)
}

// --- RegisterVisit ----------------------------------------------------------------

/// The allowance UTxO being spent by `register_tx`.
pub fn allowance_input() -> Input {
  Input {
    output_reference: own_ref(),
    output: script_output(allowance(), allowance_lovelace),
  }
}

/// A UTxO from `key`'s wallet that pays the fee (and, for the worker, the
/// deposit).
pub fn wallet_input(key: ByteArray) -> Input {
  Input {
    output_reference: mock_output_reference(1),
    output: wallet_output(key, 10_000_000),
  }
}

/// The allowance after registering a visit to `school_a`.
pub fn continuing_allowance() -> Datum {
  Allowance {
    funder,
    worker,
    destinations: destinations(),
    km_total,
    km_available: km_total - school_a_km,
    rate,
    start,
    deadline,
  }
}

/// The visit to `school_a` produced by `register_tx`.
pub fn visit_a() -> Datum {
  Visit {
    funder,
    worker,
    destination_id: school_a,
    verifier: verifier_a,
    km: school_a_km,
    amount: visit_a_amount,
    deposit,
    deadline,
  }
}

/// The trip amount of `visit_a`: `school_a_km * rate`.
pub const visit_a_amount = 12_000_000

/// A valid `RegisterVisit { destination_id: school_a }` transaction: the worker
/// spends the fresh allowance and a wallet UTxO, inside the period, while the
/// protocol is live.
pub fn register_tx() -> Transaction {
  register_tx_on(allowance(), school_a)
}

/// A `RegisterVisit { destination_id }` transaction on the allowance `before`
/// (locked with `allowance_lovelace`), with outputs built exactly as the rules
/// ask from `before` itself. Attacks pass an allowance with one bad term
/// (too few km, a zero rate, ...) and get a transaction that is otherwise
/// consistent with it.
pub fn register_tx_on(before: Datum, destination_id: ByteArray) -> Transaction {
  expect  
      Allowance {
        funder,
        worker,
        destinations,
        km_total,
        km_available,
        rate,
        start,
        deadline,
      }
    = before
  expect Some(Destination { km_round_trip: km, verifier, .. }) = list.find(
    destinations,
    fn(d) { d.id == destination_id },
  )
  let amount = km * rate
  let after = Allowance {
    funder,
    worker,
    destinations,
    km_total,
    km_available: km_available - km,
    rate,
    start,
    deadline,
  }
  let visit = Visit {
    funder,
    worker,
    destination_id,
    verifier,
    km,
    amount,
    deposit,
    deadline,
  }
  Transaction {
    ..placeholder,
    inputs: [
      Input {
        output_reference: own_ref(),
        output: script_output(before, allowance_lovelace),
      },
      wallet_input(worker),
    ],
    outputs: [
      script_output(after, allowance_lovelace - amount),
      script_output(visit, amount + deposit),
      // Change: wallet input minus the deposit (fees are not modelled).
      wallet_output(worker, 10_000_000 - deposit),
    ],
    extra_signatories: [worker],
    validity_range: in_period(),
  }
    |> with_settings(False)
}

// --- Approve / Reject ---------------------------------------------------------

/// A `visit_a` UTxO locked with exactly `amount + deposit`.
pub fn visit_input() -> Input {
  Input {
    output_reference: own_ref(),
    output: script_output(visit_a(), visit_a_amount + deposit),
  }
}

/// A valid `Approve` of `visit_a`: its verifier pays the trip and the deposit
/// to the worker, before the deadline, while the protocol is live.
pub fn approve_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [visit_input(), wallet_input(verifier_a)],
    outputs: [
      wallet_output(worker, visit_a_amount + deposit),
      wallet_output(verifier_a, 10_000_000),
    ],
    extra_signatories: [verifier_a],
    validity_range: in_period(),
  }
    |> with_settings(False)
}

/// A valid `Reject` of `visit_a`: its verifier returns the trip to the funder
/// and the deposit to the worker, before the deadline. No Settings reference
/// input: Reject does not need one (G3).
pub fn reject_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [visit_input(), wallet_input(verifier_a)],
    outputs: [
      wallet_output(funder, visit_a_amount),
      wallet_output(worker, deposit),
      wallet_output(verifier_a, 10_000_000),
    ],
    extra_signatories: [verifier_a],
    validity_range: in_period(),
  }
}

// --- Reclaim ------------------------------------------------------------------

/// A validity range starting just after the deadline, with an open upper bound
/// (Reclaim only reads the lower bound).
pub fn after_deadline() -> interval.Interval {
  interval.after(deadline + 1)
}

/// A valid `Reclaim` of the fresh allowance: the funder takes it all back after
/// the deadline. No Settings reference input (G3).
pub fn reclaim_allowance_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [allowance_input(), wallet_input(funder)],
    outputs: [wallet_output(funder, allowance_lovelace + 10_000_000)],
    extra_signatories: [funder],
    validity_range: after_deadline(),
  }
}

/// A valid `Reclaim` of `visit_a`: the funder takes the trip back and the
/// deposit returns to the worker, after the deadline. No Settings reference
/// input (G3).
pub fn reclaim_visit_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [visit_input(), wallet_input(funder)],
    outputs: [
      wallet_output(funder, visit_a_amount + 10_000_000),
      wallet_output(worker, deposit),
    ],
    extra_signatories: [funder],
    validity_range: after_deadline(),
  }
}

// --- Fixture sanity -----------------------------------------------------------

test allowance_lovelace_matches_terms() {
  allowance_lovelace == km_total * rate + reserve
}

test visit_a_amount_matches_terms() {
  visit_a_amount == school_a_km * rate
}
