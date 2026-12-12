import { type NextRequest, NextResponse } from "next/server";

import { allow, fromThisApp } from "@/server/allowlist";
import { redact, upstreamConfig } from "@/server/upstream";

// The browser's only way to the chain: a Blockfrost-compatible API at
// /api/chain/<path>, forwarded to the provider with the key added here, on the
// server. Only the endpoints the KmProof builders use are forwarded (see
// allowlist.ts); client headers and cookies are never passed on.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const TIMEOUT_MS = 20_000;

async function forward(request: NextRequest, segments: string[]): Promise<NextResponse> {
  const method = request.method;
  if (!fromThisApp(method, request.headers.get("host"), request.headers.get("origin"))) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const config = upstreamConfig();
  if (!config.ok) {
    return NextResponse.json(
      { error: `chain provider not configured: set ${config.missing} in frontend/.env.local` },
      { status: 503 },
    );
  }
  const allowed = allow(method, segments, request.nextUrl.searchParams, request.headers.get("content-type"));
  if (!allowed.ok) {
    if (allowed.status === 404) console.warn(`[api/chain] ${allowed.reason}`);
    return NextResponse.json({ error: allowed.reason }, { status: allowed.status });
  }

  const { upstream } = config;
  const headers: Record<string, string> = { ...upstream.headers };
  let body: ArrayBuffer | undefined;
  if (method === "POST") {
    body = await request.arrayBuffer();
    if (body.byteLength > (allowed.maxBody ?? 0)) {
      return NextResponse.json({ error: "body too large" }, { status: 413 });
    }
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
        "content-type": response.headers.get("content-type") ?? "application/json",
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[api/chain] upstream failed: ${redact(message, upstream.secrets)}`);
    return NextResponse.json({ error: "chain provider unreachable" }, { status: 502 });
  }
}

type Context = { params: Promise<{ path: string[] }> };

export async function GET(request: NextRequest, context: Context) {
  return forward(request, (await context.params).path);
}

export async function POST(request: NextRequest, context: Context) {
  return forward(request, (await context.params).path);
}
