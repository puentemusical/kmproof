//// Datum and redeemer types of the `kmproof` spending validator. They mirror
//// spec/kmproof.md (section "Validators"); keep both in step. The order of the
//// constructors fixes their on-chain encoding (`Allowance` = Constr 0,
//// `Visit` = Constr 1; `RegisterVisit` = Constr 0 ... `Reclaim` = Constr 3),
//// which the off-chain code relies on through the blueprint.

use aiken/crypto.{VerificationKeyHash}

/// A place the worker may visit, fixed by the funder.
pub type Destination {
  /// Identifier of the destination, e.g. a school code.
  id: ByteArray,
  /// Round-trip distance in km. Must be > 0.
  km_round_trip: Int,
  /// The key that approves or rejects visits to this destination.
  verifier: VerificationKeyHash,
}

/// The two kinds of UTxO locked at the `kmproof` address.
pub type Datum {
  /// A period budget for one worker. Only `km_available` ever changes.
  Allowance {
    funder: VerificationKeyHash,
    worker: VerificationKeyHash,
    /// Non-empty, unique ids.
    destinations: List<Destination>,
    km_total: Int,
    /// 0 <= km_available <= km_total.
    km_available: Int,
    /// Lovelace per km, > 0.
    rate: Int,
    /// Start of the period, POSIX ms.
    start: Int,
    /// End of the period, POSIX ms, > start.
    deadline: Int,
  }
  /// The amount reserved for one registered trip, waiting for its verifier.
  Visit {
    funder: VerificationKeyHash,
    worker: VerificationKeyHash,
    destination_id: ByteArray,
    verifier: VerificationKeyHash,
    km: Int,
    /// km * rate.
    amount: Int,
    /// The worker's min-ADA deposit, >= 0; always returned to the worker.
    deposit: Int,
    deadline: Int,
  }
}

/// What the transaction does with the spent `kmproof` UTxO.
pub type Redeemer {
  /// Worker splits an `Allowance` into a continuing allowance and a `Visit`.
  RegisterVisit { destination_id: ByteArray }
  /// Verifier pays a `Visit` to the worker.
  Approve
  /// Verifier returns a `Visit` to the funder (deposit to the worker).
  Reject
  /// Funder takes back an `Allowance` or a `Visit` after the deadline.
  Reclaim
}
