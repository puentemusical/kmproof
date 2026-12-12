import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/** @type {import("next").NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // kmproof-off-chain is a symlink to ../off-chain (file: dependency).
  outputFileTracingRoot: path.join(here, ".."),
  webpack(config) {
    // One copy of each package: modules imported from ../off-chain/dist resolve
    // against this component's node_modules first, so @meshsdk/core (pinned to
    // the same version on both sides) is bundled once and its classes match.
    config.resolve.modules = [path.join(here, "node_modules"), "node_modules"];
    config.experiments = { ...config.experiments, asyncWebAssembly: true, layers: true };
    return config;
  },
};

export default nextConfig;
