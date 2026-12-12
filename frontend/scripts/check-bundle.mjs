// After `next build`: fail if the provider key, or a provider URL, made it into
// anything the browser downloads (.next/static). The key must only ever live
// in the server's environment (frontend/.env.local).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const root = path.join(process.cwd(), ".next", "static");
if (!existsSync(root)) {
  console.error("check-bundle: .next/static not found; run `next build` first");
  process.exit(1);
}

// The values to look for: from the environment and frontend/.env.local.
const values = new Set();
const names = ["DEMETER_API_KEY", "BLOCKFROST_PROJECT_ID"];
for (const name of names) if (process.env[name]?.trim()) values.add(process.env[name].trim());
for (const file of [".env.local", ".env"]) {
  if (!existsSync(file)) continue;
  for (const line of readFileSync(file, "utf-8").split("\n")) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && names.includes(m[1]) && m[2] && !m[2].startsWith("#")) values.add(m[2].replace(/^["']|["']$/g, ""));
  }
}
// "demeter.run" is the key-bearing hostname. (blockfrost.io is not checked:
// Mesh's own code holds that public URL, and a Blockfrost key travels in a
// header, so its value is what is looked for.)
const patterns = ["demeter.run", ...values];

const hits = [];
function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const p = path.join(dir, entry);
    if (statSync(p).isDirectory()) walk(p);
    else {
      const text = readFileSync(p, "latin1");
      for (const [i, pattern] of patterns.entries()) {
        if (text.includes(pattern)) hits.push(`${path.relative(process.cwd(), p)}: ${i < 1 ? pattern : "<a provider key>"}`);
      }
    }
  }
}
walk(root);

if (hits.length > 0) {
  console.error("✗ check-bundle: provider secrets or URLs in the browser bundle:");
  for (const h of hits) console.error(`  ${h}`);
  process.exit(1);
}
console.log(`✓ check-bundle: no provider key or URL in .next/static (${values.size} key value(s) checked)`);
