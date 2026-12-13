import "server-only";

// The Settings deployment is bundled into the server build: a hosted
// deployment (Vercel) does not ship files from outside frontend/ to its
// functions. Rebuild after `just settings-init`.
import settingsJson from "../../../off-chain/settings.json";

// What the browser needs to bind to the deployed instance, all public: the
// Settings deployment (off-chain/settings.json, committed) and the address the
// kmproof script was deployed at. The client derives the script and Settings
// addresses from these and the blueprint bundled in kmproof-off-chain.

export type SettingsDeploymentJson = {
  seedUtxo: { txHash: string; outputIndex: number };
  authKeyHash: string;
  applyDelay: number;
};

export type PublicConfig = {
  deployment: SettingsDeploymentJson | null;
  expectedAddress: string | null;
  providerConfigured: boolean;
};

/** The deployment, or null when settings.json does not have its shape. */
export function readDeployment(json: unknown = settingsJson): SettingsDeploymentJson | null {
  const d = json as Partial<SettingsDeploymentJson> | null;
  const ok =
    typeof d?.seedUtxo?.txHash === "string" &&
    typeof d.seedUtxo.outputIndex === "number" &&
    typeof d.authKeyHash === "string" &&
    typeof d.applyDelay === "number";
  return ok ? (d as SettingsDeploymentJson) : null;
}
