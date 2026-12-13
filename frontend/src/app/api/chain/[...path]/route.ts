import { type NextRequest, NextResponse } from "next/server";

import { allow, fromThisApp } from "@/server/allowlist";
import { clientIp, RateLimiter } from "@/server/ratelimit";
import { redact, upstreamConfig } from "@/server/upstream";

// The browser's only way to the chain: a Blockfrost-compatible API at
// /api/chain/<path>, forwarded to the provider with the key added here, on the
// server. Only the endpoints the KmProof builders use are forwarded (see
// allowlist.ts); client headers and cookies are never passed on.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const TIMEOUT_MS = 20_000;

// Per client IP. A page load reads the script's UTxOs, the Settings UTxO and
// the creating transaction of each visit and of recent activity (cached in
// the page), then refreshes once a minute; building a transaction may walk a
// few transactions back for payout addresses. Submits are one per signature.
const reads = new RateLimiter({ max: 600, windowMs: 60_000 });
const submits = new RateLimiter({ max: 10, windowMs: 60_000 });

const SECURITY_HEADERS = { "x-content-type-options": "nosniff", "cache-control": "no-store" };

function json(body: unknown, status: number, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...SECURITY_HEADERS, ...headers } });
}

/** The body, or null as soon as it passes `max` bytes (never read past it). */
async function readCapped(request: NextRequest, max: number): Promise<ArrayBuffer | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(declared) || declared > max) return null;
  if (!request.body) return new ArrayBuffer(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out.buffer;
}

async function forward(request: NextRequest, segments: string[]): Promise<NextResponse> {
  const method = request.method;
  const h = request.headers;
  if (!fromThisApp(method, h.get("host"), h.get("origin"), h.get("sec-fetch-site"))) {
    return json({ error: "forbidden" }, 403);
  }
  const limited = (method === "POST" ? submits : reads).hit(clientIp(h));
  if (!limited.ok) {
    return json({ error: "too many requests" }, 429, { "retry-after": String(limited.retryAfterS) });
  }
  const config = upstreamConfig();
  if (!config.ok) {
    return json({ error: `chain provider not configured: set ${config.missing} on the server` }, 503);
  }
  const allowed = allow(method, segments, request.nextUrl.searchParams, request.headers.get("content-type"));
  if (!allowed.ok) {
    if (allowed.status === 404) console.warn(`[api/chain] ${allowed.reason}`);
    return json({ error: allowed.reason }, allowed.status);
  }

  const { upstream } = config;
  const headers: Record<string, string> = { ...upstream.headers };
  let body: ArrayBuffer | undefined;
  if (method === "POST") {
    const read = await readCapped(request, allowed.maxBody ?? 0);
    if (read === null) return json({ error: "body too large" }, 413);
    body = read;
    headers["content-type"] = allowed.contentType!;
  }

  const url = `${upstream.baseUrl}/${allowed.path}${allowed.query ? `?${allowed.query}` : ""}`;
  try {
    const response = await fetch(url, {
      method,
      headers,
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await response.text();
    return new NextResponse(redact(text, upstream.secrets), {
      status: response.status,
      headers: {
        ...SECURITY_HEADERS,
        "content-type": response.headers.get("content-type") ?? "application/json",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[api/chain] upstream failed: ${redact(message, upstream.secrets)}`);
    return json({ error: "chain provider unreachable" }, 502);
  }
}

type Context = { params: Promise<{ path: string[] }> };

export async function GET(request: NextRequest, context: Context) {
  return forward(request, (await context.params).path);
}

export async function POST(request: NextRequest, context: Context) {
  return forward(request, (await context.params).path);
}
