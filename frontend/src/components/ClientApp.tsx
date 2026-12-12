"use client";

import dynamic from "next/dynamic";

import type { PublicConfig } from "@/server/deployment";

// Mesh runs in the browser only: the app is never rendered on the server.
const App = dynamic(() => import("./App").then((m) => m.App), { ssr: false });

export function ClientApp({ config }: { config: PublicConfig }) {
  return <App config={config} />;
}
