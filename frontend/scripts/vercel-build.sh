#!/bin/sh
# Build for Vercel (Root Directory = frontend, Build Command =
# `sh scripts/vercel-build.sh`). A clean checkout lacks what the app imports:
# blueprint/plutus.json (compiled by Aiken, not committed) and off-chain/dist
# (the kmproof-off-chain library). Rebuild them as `just build` does, then
# build the app (`npm run build`, which runs check-bundle).
#
# Aiken is downloaded at the version on-chain/aiken.toml pins and checked
# against the release's SHA-256: another compiler version compiles another
# script, hence another address, and the app warns when the address it
# computes differs from KMPROOF_EXPECTED_ADDRESS.
set -eu

AIKEN_VERSION=v1.1.24
AIKEN_ASSET=aiken-x86_64-unknown-linux-musl
AIKEN_SHA256=c378acccdaf9533f3375ea623c948d3dcb21f7e8c5ecbb741162c53653470b13

app=$(cd "$(dirname "$0")/.." && pwd)
root=$(dirname "$app")

if ! grep -q "^compiler = \"$AIKEN_VERSION\"" "$root/on-chain/aiken.toml"; then
  echo "✗ on-chain/aiken.toml pins another Aiken than $AIKEN_VERSION: update this script." >&2
  exit 1
fi

if command -v aiken >/dev/null 2>&1 && aiken --version | grep -q " ${AIKEN_VERSION#v}"; then
  AIKEN=aiken
else
  tmp=$(mktemp -d)
  echo "▶ Aiken $AIKEN_VERSION: downloading"
  curl -fsSL -o "$tmp/aiken.tar.gz" \
    "https://github.com/aiken-lang/aiken/releases/download/$AIKEN_VERSION/$AIKEN_ASSET.tar.gz"
  echo "$AIKEN_SHA256  $tmp/aiken.tar.gz" | sha256sum -c - >/dev/null
  tar -xzf "$tmp/aiken.tar.gz" -C "$tmp"
  AIKEN="$tmp/$AIKEN_ASSET/aiken"
fi

echo "▶ on-chain: aiken build"
(cd "$root/on-chain" && "$AIKEN" build && mkdir -p ../blueprint && cp -f plutus.json ../blueprint/plutus.json)

echo "▶ off-chain: build (bundles the blueprint)"
(cd "$root/off-chain" && npm ci --no-fund --no-audit --loglevel=error && npm run --silent build)

echo "▶ frontend: next build + check-bundle"
cd "$app" && npm run --silent build
