import "server-only";

import { readFileSync } from "node:fs";
import path from "node:path";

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

export function readDeployment(): SettingsDeploymentJson | null {
  const file = path.join(process.cwd(), "..", "off-chain", "settings.json");
  try {
    return JSON.parse(readFileSync(file, "utf-8")) as SettingsDeploymentJson;
  } catch {
    return null;
  }
}
