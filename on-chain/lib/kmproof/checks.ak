//// Small, pure building blocks for the `kmproof` rules. Each one implements a
//// definition from spec/kmproof.md ("Definitions used by the rules").

use aiken/collection/list
use aiken/crypto.{ScriptHash, VerificationKeyHash}
use aiken/interval.{Finite}
use cardano/address.{Address, Script, VerificationKey}
use cardano/assets.{Assets}
use cardano/transaction.{Input, Output, Transaction, ValidityRange}

/// The transaction is signed by `key`.
pub fn signed_by(tx: Transaction, key: VerificationKeyHash) -> Bool {
  list.has(tx.extra_signatories, key)
}

/// The address belongs to the script `hash`, whatever its stake credential.
pub fn is_script_address(address: Address, hash: ScriptHash) -> Bool {
  address.payment_credential == Script(hash)
}

/// How many inputs come from the script `hash` (G1). Counted by payment
/// credential, so an input at the same script with another stake credential
/// counts too.
pub fn count_script_inputs(inputs: List<Input>, hash: ScriptHash) -> Int {
  list.count(
    inputs,
    fn(input) { is_script_address(input.output.address, hash) },
  )
}

/// The outputs paying to the script `hash`, whatever their stake credential.
pub fn script_outputs(outputs: List<Output>, hash: ScriptHash) -> List<Output> {
  list.filter(outputs, fn(output) { is_script_address(output.address, hash) })
}

/// Lovelace paid to `key`: the sum over every output whose payment credential
/// is that key, whatever its stake credential. Comparing sums (not single
/// outputs) stops one output from satisfying two payment rules.
pub fn lovelace_paid_to(outputs: List<Output>, key: VerificationKeyHash) -> Int {
  list.foldl(
    outputs,
    0,
    fn(output, total) {
      if output.address.payment_credential == VerificationKey(key) {
        total + assets.lovelace_of(output.value)
      } else {
        total
      }
    },
  )
}

/// The value holds lovelace and nothing else (no token dust).
pub fn only_lovelace(value: Assets) -> Bool {
  assets.without_lovelace(value) |> assets.is_zero
}

/// The lower bound of the validity range. Fails if it is open (infinite).
pub fn lower_bound(range: ValidityRange) -> Int {
  expect Finite(time) = range.lower_bound.bound_type
  time
}

/// The upper bound of the validity range. Fails if it is open (infinite).
pub fn upper_bound(range: ValidityRange) -> Int {
  expect Finite(time) = range.upper_bound.bound_type
  time
}
