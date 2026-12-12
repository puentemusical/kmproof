// Who the connected key is in the protocol, and what each role sees. Pure:
// everything comes from the UTxOs at the script address (already filtered by
// origin, see origin.ts) and the connected key.

import type { AllowanceDatum, KmProofUtxo, VisitDatum } from "kmproof-off-chain";

export type Role = "funder" | "worker" | "verifier";
export const ROLES: Role[] = ["funder", "worker", "verifier"];

export type AllowanceUtxo = KmProofUtxo<AllowanceDatum>;
export type VisitUtxo = KmProofUtxo<VisitDatum>;

export function isAllowance(u: KmProofUtxo): u is AllowanceUtxo {
  return u.datum.kind === "Allowance";
}

export function isVisit(u: KmProofUtxo): u is VisitUtxo {
  return u.datum.kind === "Visit";
}

/** The roles a key holds: one per kind of datum field that names it. */
export function rolesOf(key: string, utxos: KmProofUtxo[]): Role[] {
  const roles = new Set<Role>();
  for (const { datum } of utxos) {
    if (datum.funder === key) roles.add("funder");
    if (datum.worker === key) roles.add("worker");
    if (datum.kind === "Visit" ? datum.verifier === key : datum.destinations.some((d) => d.verifier === key)) {
      roles.add("verifier");
    }
  }
  return ROLES.filter((r) => roles.has(r));
}

/**
 * The role tabs to show: the roles the key holds, and always Funder (anyone
 * can assign an allowance), in a fixed order.
 */
export function visibleRoles(roles: Role[]): Role[] {
  return ROLES.filter((r) => r === "funder" || roles.includes(r));
}

export type RoleData = {
  funder: { allowances: AllowanceUtxo[]; visits: VisitUtxo[] };
  worker: { allowances: AllowanceUtxo[]; visits: VisitUtxo[] };
  verifier: {
    visits: VisitUtxo[];
    /** Allowances with at least one destination this key verifies. */
    allowances: AllowanceUtxo[];
  };
};

export function dataFor(key: string, utxos: KmProofUtxo[]): RoleData {
  const allowances = utxos.filter(isAllowance);
  const visits = utxos.filter(isVisit);
  const byDeadline = <T extends KmProofUtxo>(list: T[]) =>
    [...list].sort((a, b) => Number(a.datum.deadline - b.datum.deadline));
  return {
    funder: {
      allowances: byDeadline(allowances.filter((u) => u.datum.funder === key)),
      visits: byDeadline(visits.filter((u) => u.datum.funder === key)),
    },
    worker: {
      allowances: byDeadline(allowances.filter((u) => u.datum.worker === key)),
      visits: byDeadline(visits.filter((u) => u.datum.worker === key)),
    },
    verifier: {
      visits: byDeadline(visits.filter((u) => u.datum.verifier === key)),
      allowances: byDeadline(
        allowances.filter((u) => u.datum.destinations.some((d) => d.verifier === key)),
      ),
    },
  };
}

/**
 * Whether an allowance's datum is consistent with what RegisterVisit and
 * assignAllowance guarantee, and its UTxO holds what it promises. Anyone can
 * lock any datum at the script address (spec, "Unchecked creation").
 */
export function wellFormedAllowance(u: AllowanceUtxo): boolean {
  const d = u.datum;
  const ids = new Set(d.destinations.map((x) => x.id));
  return (
    d.destinations.length > 0 &&
    ids.size === d.destinations.length &&
    d.destinations.every((x) => x.kmRoundTrip > 0n) &&
    d.rate > 0n &&
    d.kmTotal > 0n &&
    d.kmAvailable >= 0n &&
    d.kmAvailable <= d.kmTotal &&
    d.start < d.deadline &&
    u.utxo.value.lovelace >= d.kmAvailable * d.rate
  );
}

/** Whether a visit's datum and value are consistent (amount and deposit held). */
export function wellFormedVisit(u: VisitUtxo): boolean {
  const d = u.datum;
  return d.km > 0n && d.amount > 0n && d.deposit >= 0n && u.utxo.value.lovelace >= d.amount + d.deposit;
}
