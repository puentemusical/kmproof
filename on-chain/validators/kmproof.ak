use aiken/collection/list
use aiken/crypto.{ScriptHash}
use aiken/interval
use cardano/address.{Address, Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, ValidityRange,
}
use helpers.{
  mock_output_reference, mock_settings_input, test_settings_policy,
  test_settings_token_name, with_settings,
}
use kmproof/checks
use kmproof/fixtures
use kmproof/types.{
  Allowance, Approve, Datum, Destination, Reclaim, Redeemer, RegisterVisit,
  Reject, Visit,
}
use protocol_settings

// Verifiable field-work reimbursements: see spec/kmproof.md, the source of
// truth for every rule below (G1-G3, R1-R9, A1-A4, J1-J3, C1-C3).
//
// One spending validator guards two kinds of UTxO at the same address: an
// `Allowance` (a worker's period budget) and a `Visit` (the amount reserved for
// one trip). The Settings instance that can pause the protocol is fixed by the
// two parameters, never by a datum or redeemer.

// ------------------------------ VALIDATOR -------------------------------------
// ------------------------------------------------------------------------------

validator kmproof(settings_policy: PolicyId, settings_token_name: AssetName) {
  spend(
    datum: Option<Datum>,
    redeemer: Redeemer,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(datum) = datum
    expect Some(own_input) = transaction.find_input(tx.inputs, own_ref)
    expect Script(own_hash) = own_input.output.address.payment_credential

    // G1. Exactly one script input, counted by payment credential.
    expect checks.count_script_inputs(tx.inputs, own_hash) == 1

    // G2. Each handler accepts only its own datum variant.
    when redeemer is {
      RegisterVisit { destination_id } ->
        register_visit(
          datum,
          destination_id,
          own_input,
          own_hash,
          settings_policy,
          settings_token_name,
          tx,
        )
      Approve -> approve(datum, settings_policy, settings_token_name, tx)
      // G3. Reject and Reclaim never read Settings, so they work while paused.
      Reject -> reject(datum, tx)
      Reclaim -> reclaim(datum, tx)
    }
  }

  else(_) {
    fail
  }
}

// ------------------------------ HANDLERS --------------------------------------
// ------------------------------------------------------------------------------

/// `RegisterVisit { destination_id }` on an `Allowance` (R1-R9): split the
/// allowance into a continuing allowance and a visit for one destination.
fn register_visit(
  datum: Datum,
  destination_id: ByteArray,
  own_input: Input,
  own_hash: ScriptHash,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  tx: Transaction,
) -> Bool {
  // G2. Only on an allowance.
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
    = datum

  // R1. Signed by the worker.
  expect checks.signed_by(tx, worker)

  // R2. Settings is a reference input and the protocol is not paused.
  let settings = protocol_settings.read(
    tx,
    settings_policy,
    settings_token_name,
  )
  expect !settings.pause_protocol

  // R3. The destination is in the allowance; km and verifier come from it,
  // never from the worker. Re-check the values the rules rely on.
  expect Some(Destination { km_round_trip: km, verifier, .. }) = list.find(
    destinations,
    fn(d) { d.id == destination_id },
  )
  expect km > 0 && rate > 0

  // R4. Enough km left.
  expect km <= km_available

  // R5. Inside the period.
  expect start <= checks.lower_bound(tx.validity_range)
  expect checks.upper_bound(tx.validity_range) <= deadline

  // R6. Exactly two script outputs, both at the spent input's full address.
  let own_address = own_input.output.address
  expect [first, second] = checks.script_outputs(tx.outputs, own_hash)
  expect first.address == own_address && second.address == own_address

  // R7. One of them is the continuing allowance: same datum except
  // km_available, and at most `km * rate` less lovelace.
  let amount = km * rate
  let continuing: Data = Allowance {
    funder,
    worker,
    destinations,
    km_total,
    km_available: km_available - km,
    rate,
    start,
    deadline,
  }
  let is_continuing = fn(output: Output) {
    output.datum == InlineDatum(continuing)
  }
  let (allowance_out, visit_out) = if is_continuing(first) {
    (first, second)
  } else {
    (second, first)
  }
  expect is_continuing(allowance_out)
  expect
    assets.lovelace_of(allowance_out.value) >= assets.lovelace_of(
      own_input.output.value,
    ) - amount

  // R8. The other is the visit, built from the allowance and the destination;
  // only `deposit` is the worker's choice.
  expect InlineDatum(visit_data) = visit_out.datum
  expect visit: Datum = visit_data
  expect Visit { deposit, .. } = visit
  let expected_visit: Data = Visit {
    funder,
    worker,
    destination_id,
    verifier,
    km,
    amount,
    deposit,
    deadline,
  }
  expect visit_data == expected_visit
  expect deposit >= 0
  expect assets.lovelace_of(visit_out.value) >= amount + deposit

  // R9. No other tokens in the script outputs.
  checks.only_lovelace(allowance_out.value) && checks.only_lovelace(
    visit_out.value,
  )
}

/// `Approve` on a `Visit` (A1-A4): the verifier pays the trip and the deposit
/// to the worker.
fn approve(
  datum: Datum,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  tx: Transaction,
) -> Bool {
  // G2. Only on a visit.
  expect Visit { worker, verifier, amount, deposit, deadline, .. } = datum

  // A1. Signed by the destination's verifier.
  expect checks.signed_by(tx, verifier)

  // A2. Settings is a reference input and the protocol is not paused.
  let settings = protocol_settings.read(
    tx,
    settings_policy,
    settings_token_name,
  )
  expect !settings.pause_protocol

  // A3. Before the deadline.
  expect checks.upper_bound(tx.validity_range) <= deadline

  // A4. The worker gets the trip and the deposit.
  checks.lovelace_paid_to(tx.outputs, worker) >= amount + deposit
}

/// `Reject` on a `Visit` (J1-J3): the verifier returns the trip to the funder
/// and the deposit to the worker. Never paused.
fn reject(datum: Datum, tx: Transaction) -> Bool {
  // G2. Only on a visit.
  expect Visit { funder, worker, verifier, amount, deposit, deadline, .. } = datum

  // J1. Signed by the destination's verifier.
  expect checks.signed_by(tx, verifier)

  // J2. Before the deadline.
  expect checks.upper_bound(tx.validity_range) <= deadline

  // J3. Amount to the funder, deposit to the worker. When both are the same
  // key, one sum must cover both, so one output cannot count twice.
  if funder == worker {
    checks.lovelace_paid_to(tx.outputs, worker) >= amount + deposit
  } else {
    and {
      checks.lovelace_paid_to(tx.outputs, funder) >= amount,
      checks.lovelace_paid_to(tx.outputs, worker) >= deposit,
    }
  }
}

/// `Reclaim` on an `Allowance` or a `Visit` (C1-C3): after the deadline the
/// funder takes back what is left; a visit's deposit still goes to the worker.
/// Never paused.
fn reclaim(datum: Datum, tx: Transaction) -> Bool {
  when datum is {
    Allowance { funder, deadline, .. } -> {
      // C1. Signed by the funder.
      expect checks.signed_by(tx, funder)
      // C2. After the deadline.
      checks.lower_bound(tx.validity_range) > deadline
    }
    Visit { funder, worker, deposit, deadline, .. } -> {
      // C1. Signed by the funder.
      expect checks.signed_by(tx, funder)
      // C2. After the deadline.
      expect checks.lower_bound(tx.validity_range) > deadline
      // C3. The deposit returns to the worker.
      checks.lovelace_paid_to(tx.outputs, worker) >= deposit
    }
  }
}

// -------------------------------- TESTS ---------------------------------------
// ------------------------------------------------------------------------------

/// Run the validator on the fixture's script input, bound to the test
/// Settings instance.
fn run(datum: Datum, redeemer: Redeemer, tx: Transaction) -> Bool {
  kmproof.spend(
    test_settings_policy,
    test_settings_token_name,
    Some(datum),
    redeemer,
    fixtures.own_ref(),
    tx,
  )
}

/// The transaction with its first input (the spent script UTxO) replaced.
fn with_own_input(tx: Transaction, input: Input) -> Transaction {
  expect [_, ..rest] = tx.inputs
  Transaction { ..tx, inputs: [input, ..rest] }
}

/// The transaction with an extra input appended.
fn with_extra_input(tx: Transaction, input: Input) -> Transaction {
  Transaction { ..tx, inputs: list.concat(tx.inputs, [input]) }
}

/// The transaction with its outputs replaced.
fn with_outputs(tx: Transaction, outputs: List<Output>) -> Transaction {
  Transaction { ..tx, outputs }
}

/// The transaction signed by `keys` only.
fn signed_by(tx: Transaction, keys: List<ByteArray>) -> Transaction {
  Transaction { ..tx, extra_signatories: keys }
}

/// The transaction with another validity range.
fn valid_during(tx: Transaction, range: ValidityRange) -> Transaction {
  Transaction { ..tx, validity_range: range }
}

/// The transaction with no reference input (no Settings).
fn without_settings(tx: Transaction) -> Transaction {
  Transaction { ..tx, reference_inputs: [] }
}

/// The script address with a stake credential.
fn staked_script_address() -> Address {
  fixtures.script_address() |> address.with_delegation_key(fixtures.stranger)
}

/// An output at the staked script address.
fn staked_script_output(datum: Datum, lovelace: Int) -> Output {
  Output {
    ..fixtures.script_output(datum, lovelace),
    address: staked_script_address(),
  }
}

/// A foreign token, for token-dust attacks.
fn with_dust(output: Output) -> Output {
  Output { ..output, value: assets.add(output.value, #"dddd", "dust", 1) }
}

/// The allowance with other terms; everything else as in the fixture.
fn allowance_with(
  destinations: List<Destination>,
  km_available: Int,
  rate: Int,
) -> Datum {
  Allowance {
    funder: fixtures.funder,
    worker: fixtures.worker,
    destinations,
    km_total: fixtures.km_total,
    km_available,
    rate,
    start: fixtures.start,
    deadline: fixtures.deadline,
  }
}

/// The fixture's destinations with `school_a` at `km` round trip.
fn school_a_at(km: Int) -> List<Destination> {
  [
    Destination {
      id: fixtures.school_a,
      km_round_trip: km,
      verifier: fixtures.verifier_a,
    },
    Destination {
      id: fixtures.school_b,
      km_round_trip: fixtures.school_b_km,
      verifier: fixtures.verifier_b,
    },
  ]
}

/// The register transaction with these two script outputs (and the worker's
/// change), everything else valid.
fn register_with(allowance_out: Output, visit_out: Output) -> Transaction {
  fixtures.register_tx()
    |> with_outputs(
        [
          allowance_out,
          visit_out,
          fixtures.wallet_output(fixtures.worker, 10_000_000 - fixtures.deposit),
        ],
      )
}

/// The valid continuing allowance output of `register_tx`.
fn good_allowance_out() -> Output {
  fixtures.script_output(
    fixtures.continuing_allowance(),
    fixtures.allowance_lovelace - fixtures.visit_a_amount,
  )
}

/// The valid visit output of `register_tx`.
fn good_visit_out() -> Output {
  fixtures.script_output(
    fixtures.visit_a(),
    fixtures.visit_a_amount + fixtures.deposit,
  )
}

/// `visit_a` with other terms; everything else as in the fixture.
fn visit_with(
  funder: ByteArray,
  verifier: ByteArray,
  km: Int,
  amount: Int,
  deposit: Int,
  deadline: Int,
) -> Datum {
  Visit {
    funder,
    worker: fixtures.worker,
    destination_id: fixtures.school_a,
    verifier,
    km,
    amount,
    deposit,
    deadline,
  }
}

/// A Settings reference input that says "not paused" but holds an NFT of
/// another policy: an impostor.
fn fake_settings_input() -> Input {
  let real = mock_settings_input(False)
  Input {
    ..real,
    output: Output {
      ..real.output,
      value: assets.from_lovelace(2_000_000)
        |> assets.add(#"2222", test_settings_token_name, 1),
    },
  }
}

const register_a = RegisterVisit { destination_id: fixtures.school_a }

// === Happy paths ==============================================================

// --- RegisterVisit ---

test register_visit_succeeds() {
  run(fixtures.allowance(), register_a, fixtures.register_tx())
}

test register_visit_to_second_destination_succeeds() {
  run(
    fixtures.allowance(),
    RegisterVisit { destination_id: fixtures.school_b },
    fixtures.register_tx_on(fixtures.allowance(), fixtures.school_b),
  )
}

test register_outputs_in_either_order_succeeds() {
  run(
    fixtures.allowance(),
    register_a,
    register_with(good_visit_out(), good_allowance_out()),
  )
}

// Control for T3: spending exactly the km left is allowed.
test register_all_remaining_km_succeeds() {
  let before = allowance_with(
    fixtures.destinations(),
    fixtures.school_a_km,
    fixtures.rate,
  )
  run(before, register_a, fixtures.register_tx_on(before, fixtures.school_a))
}

// Control for T4: the period bounds themselves are inside the period.
test register_on_period_bounds_succeeds() {
  run(
    fixtures.allowance(),
    register_a,
    fixtures.register_tx()
      |> valid_during(interval.between(fixtures.start, fixtures.deadline)),
  )
}

// Control for T7: a staked script address works when all three UTxOs share it.
test register_at_staked_script_address_succeeds() {
  let input = fixtures.allowance_input()
  run(
    fixtures.allowance(),
    register_a,
    register_with(
      Output { ..good_allowance_out(), address: staked_script_address() },
      Output { ..good_visit_out(), address: staked_script_address() },
    )
      |> with_own_input(
          Input {
            ..input,
            output: Output { ..input.output, address: staked_script_address() },
          },
        ),
  )
}

// --- Approve ---

test approve_succeeds() {
  run(fixtures.visit_a(), Approve, fixtures.approve_tx())
}

// Control for T10: the payment may be split and may go to a staked address of
// the worker's key.
test approve_split_payment_to_staked_worker_succeeds() {
  let staked_worker = fixtures.wallet_address(fixtures.worker)
    |> address.with_delegation_key(fixtures.stranger)
  run(
    fixtures.visit_a(),
    Approve,
    fixtures.approve_tx()
      |> with_outputs(
          [
            fixtures.wallet_output(fixtures.worker, fixtures.visit_a_amount),
            Output {
              ..fixtures.wallet_output(fixtures.worker, fixtures.deposit),
              address: staked_worker,
            },
          ],
        ),
  )
}

// Control for T11: approving with the deadline as the upper bound is allowed.
test approve_up_to_deadline_succeeds() {
  run(
    fixtures.visit_a(),
    Approve,
    fixtures.approve_tx()
      |> valid_during(
          interval.between(fixtures.deadline - 600_000, fixtures.deadline),
        ),
  )
}

// --- Reject (G3: no Settings in the fixture) ---

test reject_succeeds() {
  run(fixtures.visit_a(), Reject, fixtures.reject_tx())
}

test reject_while_paused_succeeds() {
  run(fixtures.visit_a(), Reject, fixtures.reject_tx() |> with_settings(True))
}

// Control for T19: when funder == worker, one sum covering both is enough.
test reject_funder_is_worker_succeeds() {
  let visit = visit_with(
    fixtures.worker,
    fixtures.verifier_a,
    fixtures.school_a_km,
    fixtures.visit_a_amount,
    fixtures.deposit,
    fixtures.deadline,
  )
  run(
    visit,
    Reject,
    fixtures.reject_tx()
      |> with_outputs(
          [
            fixtures.wallet_output(
              fixtures.worker,
              fixtures.visit_a_amount + fixtures.deposit,
            ),
          ],
        ),
  )
}

// --- Reclaim (G3: no Settings in the fixtures) ---

test reclaim_allowance_succeeds() {
  run(fixtures.allowance(), Reclaim, fixtures.reclaim_allowance_tx())
}

test reclaim_visit_succeeds() {
  run(fixtures.visit_a(), Reclaim, fixtures.reclaim_visit_tx())
}

test reclaim_while_paused_succeeds() {
  and {
    run(
      fixtures.allowance(),
      Reclaim,
      fixtures.reclaim_allowance_tx() |> with_settings(True),
    ),
    run(
      fixtures.visit_a(),
      Reclaim,
      fixtures.reclaim_visit_tx() |> with_settings(True),
    ),
  }
}

// === Attacks (spec table T1-T19): each changes one thing in a valid tx ========

// T1
test t1_register_without_worker_signature_fails() fail {
  run(
    fixtures.allowance(),
    register_a,
    fixtures.register_tx() |> signed_by([fixtures.stranger]),
  )
}

// T2
test t2_register_unknown_destination_fails() fail {
  run(
    fixtures.allowance(),
    RegisterVisit { destination_id: "SCH-999" },
    fixtures.register_tx(),
  )
}

// T3
test t3_register_more_km_than_available_fails() fail {
  let before = allowance_with(
    fixtures.destinations(),
    fixtures.school_a_km - 1,
    fixtures.rate,
  )
  run(before, register_a, fixtures.register_tx_on(before, fixtures.school_a))
}

// T4
test t4_register_before_start_fails() fail {
  run(
    fixtures.allowance(),
    register_a,
    fixtures.register_tx()
      |> valid_during(
          interval.between(fixtures.start - 1, fixtures.start + 600_000),
        ),
  )
}

test t4_register_after_deadline_fails() fail {
  run(
    fixtures.allowance(),
    register_a,
    fixtures.register_tx()
      |> valid_during(
          interval.between(fixtures.deadline - 600_000, fixtures.deadline + 1),
        ),
  )
}

test t4_register_open_upper_bound_fails() fail {
  run(
    fixtures.allowance(),
    register_a,
    fixtures.register_tx()
      |> valid_during(interval.after(fixtures.start + 86_400_000)),
  )
}

test t4_register_open_lower_bound_fails() fail {
  run(
    fixtures.allowance(),
    register_a,
    fixtures.register_tx()
      |> valid_during(interval.before(fixtures.start + 86_400_000)),
  )
}

// T5
test t5_register_while_paused_fails() fail {
  run(
    fixtures.allowance(),
    register_a,
    fixtures.register_tx() |> with_settings(True),
  )
}

test t5_register_without_settings_fails() fail {
  run(
    fixtures.allowance(),
    register_a,
    fixtures.register_tx() |> without_settings,
  )
}

test t5_register_with_fake_settings_fails() fail {
  run(
    fixtures.allowance(),
    register_a,
    Transaction {
      ..fixtures.register_tx(),
      reference_inputs: [fake_settings_input()],
    },
  )
}

test t5_approve_while_paused_fails() fail {
  run(fixtures.visit_a(), Approve, fixtures.approve_tx() |> with_settings(True))
}

test t5_approve_without_settings_fails() fail {
  run(fixtures.visit_a(), Approve, fixtures.approve_tx() |> without_settings)
}

// T6
fn register_with_continuing(after: Datum) -> Bool {
  run(
    fixtures.allowance(),
    register_a,
    register_with(
      fixtures.script_output(
        after,
        fixtures.allowance_lovelace - fixtures.visit_a_amount,
      ),
      good_visit_out(),
    ),
  )
}

test t6_continuing_allowance_other_worker_fails() fail {
  expect  
      Allowance {
        funder,
        destinations,
        km_total,
        km_available,
        rate,
        start,
        deadline,
        ..
      }
    = fixtures.continuing_allowance()
  register_with_continuing(
    Allowance {
      funder,
      worker: fixtures.stranger,
      destinations,
      km_total,
      km_available,
      rate,
      start,
      deadline,
    },
  )
}

test t6_continuing_allowance_other_rate_fails() fail {
  register_with_continuing(
    allowance_with(
      fixtures.destinations(),
      fixtures.km_total - fixtures.school_a_km,
      fixtures.rate * 2,
    ),
  )
}

test t6_continuing_allowance_other_destinations_fails() fail {
  register_with_continuing(
    allowance_with(
      school_a_at(fixtures.school_a_km * 10),
      fixtures.km_total - fixtures.school_a_km,
      fixtures.rate,
    ),
  )
}

test t6_continuing_allowance_km_not_spent_fails() fail {
  register_with_continuing(fixtures.allowance())
}

// T7
test t7_continuing_allowance_less_value_fails() fail {
  run(
    fixtures.allowance(),
    register_a,
    register_with(
      Output {
        ..good_allowance_out(),
        value: assets.from_lovelace(
          fixtures.allowance_lovelace - fixtures.visit_a_amount - 1,
        ),
      },
      good_visit_out(),
    ),
  )
}

test t7_continuing_allowance_to_wallet_fails() fail {
  run(
    fixtures.allowance(),
    register_a,
    register_with(
      Output {
        ..good_allowance_out(),
        address: fixtures.wallet_address(fixtures.worker),
      },
      good_visit_out(),
    ),
  )
}

test t7_continuing_allowance_other_stake_credential_fails() fail {
  run(
    fixtures.allowance(),
    register_a,
    register_with(
      Output { ..good_allowance_out(), address: staked_script_address() },
      good_visit_out(),
    ),
  )
}

// T8
fn register_with_visit(visit: Datum, lovelace: Int) -> Bool {
  run(
    fixtures.allowance(),
    register_a,
    register_with(good_allowance_out(), fixtures.script_output(visit, lovelace)),
  )
}

// The visit holds the full value, so only the datum's `amount` is wrong (R8):
// a later Approve would read the lower amount.
test t8_visit_amount_below_km_times_rate_fails() fail {
  register_with_visit(
    visit_with(
      fixtures.funder,
      fixtures.verifier_a,
      fixtures.school_a_km,
      fixtures.visit_a_amount - 1,
      fixtures.deposit,
      fixtures.deadline,
    ),
    fixtures.visit_a_amount + fixtures.deposit,
  )
}

test t8_visit_other_verifier_fails() fail {
  register_with_visit(
    visit_with(
      fixtures.funder,
      fixtures.stranger,
      fixtures.school_a_km,
      fixtures.visit_a_amount,
      fixtures.deposit,
      fixtures.deadline,
    ),
    fixtures.visit_a_amount + fixtures.deposit,
  )
}

test t8_visit_later_deadline_fails() fail {
  register_with_visit(
    visit_with(
      fixtures.funder,
      fixtures.verifier_a,
      fixtures.school_a_km,
      fixtures.visit_a_amount,
      fixtures.deposit,
      fixtures.deadline + 1,
    ),
    fixtures.visit_a_amount + fixtures.deposit,
  )
}

test t8_visit_less_value_than_due_fails() fail {
  register_with_visit(
    fixtures.visit_a(),
    fixtures.visit_a_amount + fixtures.deposit - 1,
  )
}

test t8_visit_negative_deposit_fails() fail {
  register_with_visit(
    visit_with(
      fixtures.funder,
      fixtures.verifier_a,
      fixtures.school_a_km,
      fixtures.visit_a_amount,
      -1,
      fixtures.deadline,
    ),
    fixtures.visit_a_amount - 1,
  )
}

// T9
test t9_approve_by_stranger_fails() fail {
  run(
    fixtures.visit_a(),
    Approve,
    fixtures.approve_tx() |> signed_by([fixtures.stranger]),
  )
}

test t9_approve_by_other_destinations_verifier_fails() fail {
  run(
    fixtures.visit_a(),
    Approve,
    fixtures.approve_tx() |> signed_by([fixtures.verifier_b]),
  )
}

test t9_approve_by_worker_fails() fail {
  run(
    fixtures.visit_a(),
    Approve,
    fixtures.approve_tx() |> signed_by([fixtures.worker]),
  )
}

test t9_reject_by_stranger_fails() fail {
  run(
    fixtures.visit_a(),
    Reject,
    fixtures.reject_tx() |> signed_by([fixtures.stranger]),
  )
}

// T10
test t10_approve_paying_less_fails() fail {
  run(
    fixtures.visit_a(),
    Approve,
    fixtures.approve_tx()
      |> with_outputs(
          [
            fixtures.wallet_output(
              fixtures.worker,
              fixtures.visit_a_amount + fixtures.deposit - 1,
            ),
          ],
        ),
  )
}

test t10_approve_paying_someone_else_fails() fail {
  run(
    fixtures.visit_a(),
    Approve,
    fixtures.approve_tx()
      |> with_outputs(
          [
            fixtures.wallet_output(
              fixtures.stranger,
              fixtures.visit_a_amount + fixtures.deposit,
            ),
          ],
        ),
  )
}

// T11
test t11_approve_after_deadline_fails() fail {
  run(
    fixtures.visit_a(),
    Approve,
    fixtures.approve_tx()
      |> valid_during(
          interval.between(fixtures.deadline - 600_000, fixtures.deadline + 1),
        ),
  )
}

test t11_approve_open_upper_bound_fails() fail {
  run(
    fixtures.visit_a(),
    Approve,
    fixtures.approve_tx()
      |> valid_during(interval.after(fixtures.start + 86_400_000)),
  )
}

// J2 (no row in the table): reject after the deadline.
test reject_after_deadline_fails() fail {
  run(
    fixtures.visit_a(),
    Reject,
    fixtures.reject_tx()
      |> valid_during(
          interval.between(fixtures.deadline - 600_000, fixtures.deadline + 1),
        ),
  )
}

// T12
test t12_reclaim_at_deadline_fails() fail {
  run(
    fixtures.allowance(),
    Reclaim,
    fixtures.reclaim_allowance_tx()
      |> valid_during(interval.after(fixtures.deadline)),
  )
}

test t12_reclaim_open_lower_bound_fails() fail {
  run(
    fixtures.visit_a(),
    Reclaim,
    fixtures.reclaim_visit_tx()
      |> valid_during(interval.before(fixtures.deadline + 600_000)),
  )
}

test t12_reclaim_allowance_without_funder_fails() fail {
  run(
    fixtures.allowance(),
    Reclaim,
    fixtures.reclaim_allowance_tx() |> signed_by([fixtures.stranger]),
  )
}

test t12_reclaim_visit_by_worker_fails() fail {
  run(
    fixtures.visit_a(),
    Reclaim,
    fixtures.reclaim_visit_tx() |> signed_by([fixtures.worker]),
  )
}

// T13
test t13_reject_keeping_deposit_fails() fail {
  run(
    fixtures.visit_a(),
    Reject,
    fixtures.reject_tx()
      |> with_outputs(
          [
            fixtures.wallet_output(
              fixtures.funder,
              fixtures.visit_a_amount + fixtures.deposit,
            ),
            fixtures.wallet_output(fixtures.worker, fixtures.deposit - 1),
          ],
        ),
  )
}

test t13_reject_shorting_funder_fails() fail {
  run(
    fixtures.visit_a(),
    Reject,
    fixtures.reject_tx()
      |> with_outputs(
          [
            fixtures.wallet_output(fixtures.funder, fixtures.visit_a_amount - 1),
            fixtures.wallet_output(fixtures.worker, fixtures.deposit),
          ],
        ),
  )
}

test t13_reclaim_visit_keeping_deposit_fails() fail {
  run(
    fixtures.visit_a(),
    Reclaim,
    fixtures.reclaim_visit_tx()
      |> with_outputs(
          [
            fixtures.wallet_output(
              fixtures.funder,
              fixtures.visit_a_amount + fixtures.deposit,
            ),
            fixtures.wallet_output(fixtures.worker, fixtures.deposit - 1),
          ],
        ),
  )
}

// T14
fn second_script_input(address: Address, datum: Datum, lovelace: Int) -> Input {
  Input {
    output_reference: mock_output_reference(2),
    output: Output { ..fixtures.script_output(datum, lovelace), address },
  }
}

test t14_register_with_second_allowance_fails() fail {
  run(
    fixtures.allowance(),
    register_a,
    fixtures.register_tx()
      |> with_extra_input(
          second_script_input(
            fixtures.script_address(),
            fixtures.allowance(),
            fixtures.allowance_lovelace,
          ),
        ),
  )
}

test t14_approve_two_visits_paying_once_fails() fail {
  run(
    fixtures.visit_a(),
    Approve,
    fixtures.approve_tx()
      |> with_extra_input(
          second_script_input(
            fixtures.script_address(),
            fixtures.visit_a(),
            fixtures.visit_a_amount + fixtures.deposit,
          ),
        ),
  )
}

test t14_approve_with_visit_at_staked_script_fails() fail {
  run(
    fixtures.visit_a(),
    Approve,
    fixtures.approve_tx()
      |> with_extra_input(
          second_script_input(
            staked_script_address(),
            fixtures.visit_a(),
            fixtures.visit_a_amount + fixtures.deposit,
          ),
        ),
  )
}

test t14_reclaim_two_visits_fails() fail {
  run(
    fixtures.visit_a(),
    Reclaim,
    fixtures.reclaim_visit_tx()
      |> with_extra_input(
          second_script_input(
            staked_script_address(),
            fixtures.visit_a(),
            fixtures.visit_a_amount + fixtures.deposit,
          ),
        ),
  )
}

// T15
test t15_register_on_visit_fails() fail {
  run(
    fixtures.visit_a(),
    register_a,
    fixtures.register_tx() |> with_own_input(fixtures.visit_input()),
  )
}

test t15_approve_on_allowance_fails() fail {
  run(
    fixtures.allowance(),
    Approve,
    fixtures.approve_tx() |> with_own_input(fixtures.allowance_input()),
  )
}

test t15_reject_on_allowance_fails() fail {
  run(
    fixtures.allowance(),
    Reject,
    fixtures.reject_tx() |> with_own_input(fixtures.allowance_input()),
  )
}

// T16
test t16_dust_in_continuing_allowance_fails() fail {
  run(
    fixtures.allowance(),
    register_a,
    register_with(with_dust(good_allowance_out()), good_visit_out()),
  )
}

test t16_dust_in_visit_fails() fail {
  run(
    fixtures.allowance(),
    register_a,
    register_with(good_allowance_out(), with_dust(good_visit_out())),
  )
}

// T17
test t17_register_zero_km_destination_fails() fail {
  let before = allowance_with(school_a_at(0), fixtures.km_total, fixtures.rate)
  run(before, register_a, fixtures.register_tx_on(before, fixtures.school_a))
}

test t17_register_negative_km_destination_fails() fail {
  let before = allowance_with(
    school_a_at(-10),
    fixtures.km_total,
    fixtures.rate,
  )
  run(before, register_a, fixtures.register_tx_on(before, fixtures.school_a))
}

test t17_register_zero_rate_fails() fail {
  let before = allowance_with(fixtures.destinations(), fixtures.km_total, 0)
  run(before, register_a, fixtures.register_tx_on(before, fixtures.school_a))
}

test t17_register_negative_rate_fails() fail {
  let before = allowance_with(fixtures.destinations(), fixtures.km_total, -1)
  run(before, register_a, fixtures.register_tx_on(before, fixtures.school_a))
}

// T18
test t18_register_third_script_output_fails() fail {
  let tx = fixtures.register_tx()
  run(
    fixtures.allowance(),
    register_a,
    tx
      |> with_outputs(
          list.concat(
            tx.outputs,
            [fixtures.script_output(fixtures.visit_a(), 2_000_000)],
          ),
        ),
  )
}

test t18_register_third_output_at_staked_script_fails() fail {
  let tx = fixtures.register_tx()
  run(
    fixtures.allowance(),
    register_a,
    tx
      |> with_outputs(
          list.concat(
            tx.outputs,
            [staked_script_output(fixtures.visit_a(), 2_000_000)],
          ),
        ),
  )
}

// T19: with funder == worker, one output of `amount` would satisfy both
// "funder gets amount" and "worker gets deposit" if checked separately.
test t19_reject_funder_is_worker_paid_once_fails() fail {
  let visit = visit_with(
    fixtures.worker,
    fixtures.verifier_a,
    fixtures.school_a_km,
    fixtures.visit_a_amount,
    fixtures.deposit,
    fixtures.deadline,
  )
  run(
    visit,
    Reject,
    fixtures.reject_tx()
      |> with_outputs(
          [fixtures.wallet_output(fixtures.worker, fixtures.visit_a_amount)],
        ),
  )
}
