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

// Each rule names who makes the call. Nothing else is forwarded: the builders
// evaluate scripts locally (no utils/txs/evaluate), and read no scripts,
// assets, genesis or past epochs. A call missing here is refused with a 404
// and logged by the route ("not allowed: ...").
const RULES: Rule[] = [
  // Wallet and script UTxOs; Settings UTxO by its NFT (findSettingsUtxo).
  { method: "GET", path: new RegExp(`^addresses/${BECH32_ADDR}/utxos(/${HEX}{56,120})?$`) },
  // Activity at the script address (recentActivity).
  { method: "GET", path: new RegExp(`^addresses/${BECH32_ADDR}/transactions$`) },
  // Confirmation (waitForTx), inputs of a creating tx (trustedUtxos,
  // payoutAddressOf), and inputs the local evaluator resolves.
  { method: "GET", path: new RegExp(`^txs/${HEX}{64}(/utxos)?$`) },
  // Protocol parameters (TxBuilder) and the chain's time (chainNow).
  { method: "GET", path: /^epochs\/latest\/parameters$/ },
  { method: "GET", path: /^blocks\/latest$/ },
  // Submit: one signed transaction, CBOR, at most 16 KiB (the protocol's
  // maximum transaction size) plus room.
  {
    method: "POST",
    path: /^tx\/submit$/,
    contentTypes: ["application/cbor"],
    maxBody: 32 * 1024,
  },
];

/**
 * Query parameters a forwarded GET may carry (Blockfrost pagination), and
 * the values each accepts.
 */
const QUERY: Record<string, RegExp> = {
  page: /^[1-9][0-9]{0,3}$/,
  count: /^([1-9]|[1-9][0-9]|100)$/,
  order: /^(asc|desc)$/,
};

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
    if (!Object.hasOwn(QUERY, key) || !QUERY[key]!.test(value) || query.has(key)) {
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

/**
 * The hosts this app is served at: loopback (`just frontend`), the hosts in
 * KMPROOF_ALLOWED_HOSTS (comma-separated, e.g. a custom domain), and on Vercel
 * the deployment's own hosts, from its system environment variables.
 */
export function allowedHosts(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const hosts = new Set<string>();
  const add = (value: string | undefined) => {
    for (const h of (value ?? "").split(",")) {
      const host = h.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
      if (host) hosts.add(host);
    }
  };
  add(env.KMPROOF_ALLOWED_HOSTS);
  add(env.VERCEL_PROJECT_PRODUCTION_URL);
  add(env.VERCEL_BRANCH_URL);
  add(env.VERCEL_URL);
  return hosts;
}

const LOOPBACK = /^(127\.0\.0\.1|localhost)(:\d+)?$/;

/**
 * Whether a request comes from this app's own pages:
 * - its Host is one this app is served at (blocks DNS rebinding);
 * - a browser's `Sec-Fetch-Site`, when sent, says same-origin, so another
 *   site's page cannot use the proxy through its visitors' browsers;
 * - a POST carries an Origin equal to the Host.
 * A client outside a browser can forge these headers: the allowlist and the
 * rate limit are what hold for it.
 */
export function fromThisApp(
  method: string,
  host: string | null,
  origin: string | null,
  fetchSite: string | null = null,
  hosts: Set<string> = allowedHosts(),
): boolean {
  const h = (host ?? "").toLowerCase();
  if (!h || !(LOOPBACK.test(h) || hosts.has(h))) return false;
  if (fetchSite !== null && fetchSite !== "same-origin") return false;
  if (method !== "POST") return true;
  if (!origin) return false;
  try {
    return new URL(origin).host.toLowerCase() === h;
  } catch {
    return false;
  }
}
