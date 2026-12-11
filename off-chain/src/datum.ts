import {
  byteString,
  conStr,
  deserializeDatum,
  integer,
  list,
  type PlutusData,
  serializeData,
} from "@meshsdk/core";

// Encoding of the `kmproof` datum and redeemer as Plutus data. It mirrors
// on-chain/lib/kmproof/types.ak through `LAYOUT`, whose constructor indices
// are that file's constructor order and whose field order is its field order
// (src/contract.test.ts checks it against the bundled blueprint):
//
//   Datum:    Allowance = Constr 0, Visit = Constr 1
//   Redeemer: RegisterVisit = Constr 0, Approve = 1, Reject = 2, Reclaim = 3
//   Destination = Constr 0 (a record)
//
// Change both sides together. Key hashes and byte arrays are hex strings;
// every on-chain `Int` is a bigint (lovelace, km, and POSIX ms alike), so
// decoding never loses precision.
//
// Like ./contract.ts, this module has no Node-only dependencies.

/** A place the worker may visit, fixed by the funder. */
export type Destination = {
  /** Identifier of the destination (e.g. a school code), hex-encoded bytes. */
  id: string;
  /** Round-trip distance in km; > 0. */
  kmRoundTrip: bigint;
  /** Payment key hash of the verifier for this destination (28 bytes, hex). */
  verifier: string;
};

/** A period budget for one worker. Only `kmAvailable` ever changes. */
export type AllowanceDatum = {
  kind: "Allowance";
  funder: string;
  worker: string;
  /** Non-empty, unique ids. */
  destinations: Destination[];
  kmTotal: bigint;
  /** 0 <= kmAvailable <= kmTotal. */
  kmAvailable: bigint;
  /** Lovelace per km; > 0. */
  rate: bigint;
  /** Start of the period, POSIX ms. */
  start: bigint;
  /** End of the period, POSIX ms; > start. */
  deadline: bigint;
};

/** The amount reserved for one registered trip, waiting for its verifier. */
export type VisitDatum = {
  kind: "Visit";
  funder: string;
  worker: string;
  destinationId: string;
  verifier: string;
  km: bigint;
  /** km * rate. */
  amount: bigint;
  /** The worker's min-ADA deposit; always returned to the worker. */
  deposit: bigint;
  deadline: bigint;
};

export type KmProofDatum = AllowanceDatum | VisitDatum;

/** What a transaction does with the spent `kmproof` UTxO. */
export type KmProofRedeemer =
  | { kind: "RegisterVisit"; destinationId: string }
  | { kind: "Approve" }
  | { kind: "Reject" }
  | { kind: "Reclaim" };

/**
 * Constructor index and field order of each type, as on-chain/lib/kmproof/types.ak
 * declares them (and the blueprint publishes them). The encoder and the decoder
 * both read this table, so a test can hold it against the blueprint.
 */
export const LAYOUT = {
  Allowance: {
    index: 0,
    fields: [
      "funder",
      "worker",
      "destinations",
      "km_total",
      "km_available",
      "rate",
      "start",
      "deadline",
    ],
  },
  Visit: {
    index: 1,
    fields: [
      "funder",
      "worker",
      "destination_id",
      "verifier",
      "km",
      "amount",
      "deposit",
      "deadline",
    ],
  },
  Destination: { index: 0, fields: ["id", "km_round_trip", "verifier"] },
  RegisterVisit: { index: 0, fields: ["destination_id"] },
  Approve: { index: 1, fields: [] },
  Reject: { index: 2, fields: [] },
  Reclaim: { index: 3, fields: [] },
} as const satisfies Record<string, { index: number; fields: readonly string[] }>;

type Layout = keyof typeof LAYOUT;
type FieldsOf<L extends Layout> = (typeof LAYOUT)[L]["fields"][number];

/** A constructor of `layout` from its fields by name, in the layout's order. */
function construct<L extends Layout>(
  layout: L,
  fields: Record<FieldsOf<L>, PlutusData>,
): PlutusData {
  const { index, fields: names } = LAYOUT[layout];
  return conStr(
    index,
    (names as readonly FieldsOf<L>[]).map((n) => fields[n]),
  );
}

// --- Encoding -----------------------------------------------------------------

/** A key hash: 28 bytes in hex. */
function keyHash(hex: string, field: string): PlutusData {
  if (!/^[0-9a-fA-F]{56}$/.test(hex)) {
    throw new Error(`${field}: expected a 28-byte key hash in hex, got "${hex}"`);
  }
  return byteString(hex.toLowerCase());
}

/** Arbitrary bytes in hex. */
function bytes(hex: string, field: string): PlutusData {
  if (!/^([0-9a-fA-F]{2})*$/.test(hex)) {
    throw new Error(`${field}: expected hex-encoded bytes, got "${hex}"`);
  }
  return byteString(hex.toLowerCase());
}

/** The datum as Plutus data (Mesh JSON form). */
export function datumToData(datum: KmProofDatum): PlutusData {
  if (datum.kind === "Allowance") {
    return construct("Allowance", {
      funder: keyHash(datum.funder, "funder"),
      worker: keyHash(datum.worker, "worker"),
      destinations: list(
        datum.destinations.map((d) =>
          construct("Destination", {
            id: bytes(d.id, "destination id"),
            km_round_trip: integer(d.kmRoundTrip),
            verifier: keyHash(d.verifier, "destination verifier"),
          }),
        ),
      ),
      km_total: integer(datum.kmTotal),
      km_available: integer(datum.kmAvailable),
      rate: integer(datum.rate),
      start: integer(datum.start),
      deadline: integer(datum.deadline),
    });
  }
  return construct("Visit", {
    funder: keyHash(datum.funder, "funder"),
    worker: keyHash(datum.worker, "worker"),
    destination_id: bytes(datum.destinationId, "destination id"),
    verifier: keyHash(datum.verifier, "verifier"),
    km: integer(datum.km),
    amount: integer(datum.amount),
    deposit: integer(datum.deposit),
    deadline: integer(datum.deadline),
  });
}

/** The datum as CBOR hex, as an inline datum holds it. */
export function datumToCbor(datum: KmProofDatum): string {
  return serializeData(datumToData(datum), "JSON");
}

/** The redeemer as Plutus data (Mesh JSON form). */
export function redeemerToData(redeemer: KmProofRedeemer): PlutusData {
  if (redeemer.kind === "RegisterVisit") {
    return construct("RegisterVisit", {
      destination_id: bytes(redeemer.destinationId, "destination id"),
    });
  }
  return construct(redeemer.kind, {});
}

/** The redeemer as CBOR hex. */
export function redeemerToCbor(redeemer: KmProofRedeemer): string {
  return serializeData(redeemerToData(redeemer), "JSON");
}

// --- Decoding -----------------------------------------------------------------

// The JSON form `deserializeDatum` returns: { constructor, fields }, { bytes },
// { int }, { list }. Each reader checks the shape and names the field it reads,
// so a malformed datum (anyone can lock one, see spec "Unchecked creation")
// fails with a clear message instead of producing a half-read object.

type Json = Record<string, unknown>;

function asConstr(data: unknown, field: string): { index: number; fields: unknown[] } {
  const d = data as Json;
  if (d === null || typeof d !== "object" || !("constructor" in d) || !Array.isArray(d.fields)) {
    throw new Error(`${field}: expected a constructor`);
  }
  return { index: Number(d.constructor), fields: d.fields };
}

/** The fields of a `layout` constructor, by name. */
function asFields<L extends Layout>(
  data: unknown,
  field: string,
  layout: L,
): Record<FieldsOf<L>, unknown> {
  const { index, fields: names } = LAYOUT[layout];
  const c = asConstr(data, field);
  if (c.index !== index || c.fields.length !== names.length) {
    throw new Error(
      `${field}: expected constructor ${index} with ${names.length} fields, ` +
        `got constructor ${c.index} with ${c.fields.length}`,
    );
  }
  return Object.fromEntries(names.map((n, i) => [n, c.fields[i]])) as Record<
    FieldsOf<L>,
    unknown
  >;
}

function asBytes(data: unknown, field: string): string {
  const d = data as Json;
  if (d === null || typeof d !== "object" || typeof d.bytes !== "string") {
    throw new Error(`${field}: expected bytes`);
  }
  return d.bytes.toLowerCase();
}

function asKeyHash(data: unknown, field: string): string {
  const hex = asBytes(data, field);
  if (hex.length !== 56) throw new Error(`${field}: expected a 28-byte key hash`);
  return hex;
}

function asInt(data: unknown, field: string): bigint {
  const d = data as Json;
  if (d === null || typeof d !== "object" || !("int" in d)) {
    throw new Error(`${field}: expected an integer`);
  }
  return BigInt(d.int as bigint | number | string);
}

function asList(data: unknown, field: string): unknown[] {
  const d = data as Json;
  if (d === null || typeof d !== "object" || !Array.isArray(d.list)) {
    throw new Error(`${field}: expected a list`);
  }
  return d.list;
}

/** Read a datum from Plutus data (Mesh JSON form). Throws if malformed. */
export function datumFromData(data: unknown): KmProofDatum {
  const { index } = asConstr(data, "datum");
  if (index === LAYOUT.Allowance.index) {
    const f = asFields(data, "Allowance", "Allowance");
    return {
      kind: "Allowance",
      funder: asKeyHash(f.funder, "funder"),
      worker: asKeyHash(f.worker, "worker"),
      destinations: asList(f.destinations, "destinations").map((d, i) => {
        const df = asFields(d, `destinations[${i}]`, "Destination");
        return {
          id: asBytes(df.id, `destinations[${i}].id`),
          kmRoundTrip: asInt(df.km_round_trip, `destinations[${i}].km_round_trip`),
          verifier: asKeyHash(df.verifier, `destinations[${i}].verifier`),
        };
      }),
      kmTotal: asInt(f.km_total, "km_total"),
      kmAvailable: asInt(f.km_available, "km_available"),
      rate: asInt(f.rate, "rate"),
      start: asInt(f.start, "start"),
      deadline: asInt(f.deadline, "deadline"),
    };
  }
  if (index === LAYOUT.Visit.index) {
    const f = asFields(data, "Visit", "Visit");
    return {
      kind: "Visit",
      funder: asKeyHash(f.funder, "funder"),
      worker: asKeyHash(f.worker, "worker"),
      destinationId: asBytes(f.destination_id, "destination_id"),
      verifier: asKeyHash(f.verifier, "verifier"),
      km: asInt(f.km, "km"),
      amount: asInt(f.amount, "amount"),
      deposit: asInt(f.deposit, "deposit"),
      deadline: asInt(f.deadline, "deadline"),
    };
  }
  throw new Error(`datum: unknown constructor ${index}`);
}

/** Read a datum from CBOR hex (an inline datum). Throws if malformed. */
export function datumFromCbor(cbor: string): KmProofDatum {
  return datumFromData(deserializeDatum(cbor));
}

/** Read a redeemer from CBOR hex. Throws if malformed. */
export function redeemerFromCbor(cbor: string): KmProofRedeemer {
  const data = deserializeDatum(cbor);
  const { index } = asConstr(data, "redeemer");
  switch (index) {
    case LAYOUT.RegisterVisit.index: {
      const f = asFields(data, "RegisterVisit", "RegisterVisit");
      return { kind: "RegisterVisit", destinationId: asBytes(f.destination_id, "destination_id") };
    }
    case LAYOUT.Approve.index:
      asFields(data, "Approve", "Approve");
      return { kind: "Approve" };
    case LAYOUT.Reject.index:
      asFields(data, "Reject", "Reject");
      return { kind: "Reject" };
    case LAYOUT.Reclaim.index:
      asFields(data, "Reclaim", "Reclaim");
      return { kind: "Reclaim" };
    default:
      throw new Error(`redeemer: unknown constructor ${index}`);
  }
}
