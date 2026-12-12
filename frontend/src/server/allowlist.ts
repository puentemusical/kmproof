// Which provider calls the /api/chain proxy forwards: only the Blockfrost
// endpoints the KmProof builders (Mesh TxBuilder, BlockfrostProvider) use.
// Pure, so it is unit-tested; the key never appears here.

export type Method = "GET" | "POST";

type Rule = {
  method: Method;
  path: RegExp;
  /** Content types accepted for a POST body. */
  contentTypes?: string[];
  /** Max body size for a POST, bytes. */
  maxBody?: number;
};

const HEX = "[0-9a-f]";
const BECH32_ADDR = "addr_test1[0-9a-z]{20,120}";

const RULES: Rule[] = [
  { method: "GET", path: new RegExp(`^addresses/${BECH32_ADDR}/utxos(/${HEX}{56,120})?$`) },
  { method: "GET", path: new RegExp(`^addresses/${BECH32_ADDR}/transactions$`) },
  { method: "GET", path: new RegExp(`^txs/${HEX}{64}(/utxos)?$`) },
  { method: "GET", path: /^epochs\/(latest|\d{1,6})\/parameters$/ },
  { method: "GET", path: new RegExp(`^blocks/(latest|${HEX}{64})$`) },
  { method: "GET", path: new RegExp(`^scripts/${HEX}{56}(/cbor|/json)?$`) },
  { method: "GET", path: new RegExp(`^assets/${HEX}{56,120}(/addresses)?$`) },
  { method: "GET", path: /^genesis$/ },
  {
    method: "POST",
    path: /^tx\/submit$/,
    contentTypes: ["application/cbor"],
    maxBody: 64 * 1024,
  },
  {
    method: "POST",
    path: /^utils\/txs\/evaluate(\/utxos)?$/,
    contentTypes: ["application/json", "application/cbor"],
    maxBody: 512 * 1024,
  },
];

/** Query parameters a forwarded GET may carry (Blockfrost pagination). */
const QUERY_KEYS = new Set(["page", "count", "order"]);

export type Allowed =
  | { ok: true; path: string; query: string; maxBody?: number; contentType?: string }
  | { ok: false; status: number; reason: string };

/**
 * Whether `method path?query` may be forwarded, and the normalized path and
 * query to forward. `contentType` is the request's, for a POST.
 */
export function allow(
  method: string,
  segments: string[],
  search: URLSearchParams,
  contentType?: string | null,
): Allowed {
  if (segments.some((s) => s === "" || s === "." || s === ".." || /[^A-Za-z0-9_]/.test(s))) {
    return { ok: false, status: 400, reason: "bad path" };
  }
  const path = segments.join("/");
  const rule = RULES.find((r) => r.method === method && r.path.test(path));
  if (!rule) return { ok: false, status: 404, reason: `not allowed: ${method} ${path}` };

  const query = new URLSearchParams();
  for (const [key, value] of search) {
    if (!QUERY_KEYS.has(key) || !/^[a-z0-9]{1,8}$/.test(value)) {
      return { ok: false, status: 400, reason: `query not allowed: ${key}` };
    }
    query.set(key, value);
  }

  if (method === "POST") {
    const type = (contentType ?? "").split(";")[0]!.trim().toLowerCase();
    if (!rule.contentTypes!.includes(type)) {
      return { ok: false, status: 415, reason: `content type not allowed: ${type}` };
    }
    return { ok: true, path, query: query.toString(), maxBody: rule.maxBody, contentType: type };
  }
  return { ok: true, path, query: query.toString() };
}

/** Whether a request comes from this app: a loopback host, same-origin POST. */
export function fromThisApp(
  method: string,
  host: string | null,
  origin: string | null,
): boolean {
  if (!host || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return false;
  if (method !== "POST") return true;
  if (!origin) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
