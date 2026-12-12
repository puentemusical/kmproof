import "server-only";

// The provider's URL and credentials. Server-only: the build fails if a
// client component imports this module, so the key cannot reach a browser
// bundle. Values come from frontend/.env.local (git-ignored).

export type Upstream = { baseUrl: string; headers: Record<string, string>; secrets: string[] };

export type UpstreamConfig =
  | { ok: true; upstream: Upstream; provider: "demeter" | "blockfrost" }
  | { ok: false; missing: string };

export function upstreamConfig(env: NodeJS.ProcessEnv = process.env): UpstreamConfig {
  const provider = (env.CHAIN_PROVIDER ?? "demeter").trim().toLowerCase();
  if (provider === "blockfrost") {
    const id = (env.BLOCKFROST_PROJECT_ID ?? "").trim();
    if (!id) return { ok: false, missing: "BLOCKFROST_PROJECT_ID" };
    if (!id.startsWith("preprod")) return { ok: false, missing: "a preprod BLOCKFROST_PROJECT_ID" };
    return {
      ok: true,
      provider: "blockfrost",
      upstream: {
        baseUrl: "https://cardano-preprod.blockfrost.io/api/v0",
        headers: { project_id: id },
        secrets: [id],
      },
    };
  }
  const key = (env.DEMETER_API_KEY ?? "").trim();
  if (!key) return { ok: false, missing: "DEMETER_API_KEY" };
  if (!/^[A-Za-z0-9_-]+$/.test(key)) return { ok: false, missing: "a valid DEMETER_API_KEY" };
  return {
    ok: true,
    provider: "demeter",
    upstream: {
      baseUrl: `https://${key}.cardano-preprod.blockfrost-m1.demeter.run/api/v0`,
      headers: {},
      secrets: [key],
    },
  };
}

/** Remove the key, and any provider URL, from a text sent back or logged. */
export function redact(text: string, secrets: string[]): string {
  let out = text.replace(/https?:\/\/[^\s"']*(demeter\.run|blockfrost\.io)[^\s"']*/g, "<provider-url>");
  for (const s of secrets) if (s) out = out.split(s).join("<redacted>");
  return out;
}
