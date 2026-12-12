import { ClientApp } from "@/components/ClientApp";
import { readDeployment } from "@/server/deployment";
import { upstreamConfig } from "@/server/upstream";

export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <ClientApp
      config={{
        deployment: readDeployment(),
        expectedAddress: process.env.KMPROOF_EXPECTED_ADDRESS?.trim() || null,
        providerConfigured: upstreamConfig().ok,
      }}
    />
  );
}
