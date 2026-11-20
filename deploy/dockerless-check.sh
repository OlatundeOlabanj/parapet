#!/usr/bin/env bash
# Reproduces what the Dockerfile does, without Docker: copies ONLY the files the image copies into a clean directory,
# runs `npm ci --omit=dev`, starts the engine the way the image does, and runs the image's HEALTHCHECK command.
# It proves the image contents are sufficient. It does not prove Docker itself works.
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
W="$(mktemp -d)"
trap 'kill "${PID:-0}" 2>/dev/null || true; rm -rf "$W"' EXIT
mkdir -p "$W/sdk" "$W/engine" "$W/agent" "$W/merchant" "$W/data"
cp "$SRC/sdk/package.json" "$SRC/sdk/package-lock.json" "$W/sdk/"; cp -r "$SRC/sdk/src" "$W/sdk/src"
cp "$SRC/engine/package.json" "$SRC/engine/package-lock.json" "$SRC/engine/.npmrc" "$W/engine/"
( cd "$W/engine" && npm ci --omit=dev 2>&1 | tail -1 )
cp -r "$SRC/engine/src" "$W/engine/src"; cp -r "$SRC/agent/src" "$W/agent/src"; cp -r "$SRC/merchant/src" "$W/merchant/src"; cp -r "$SRC/config" "$W/config"
echo "files in the image context: $(find "$W" -path '*/node_modules' -prune -o -type f -print | wc -l); docs/ contracts/ web/ present: $(ls -d "$W"/docs "$W"/contracts "$W"/web 2>/dev/null | wc -l)"
export NODE_ENV=production HOST=0.0.0.0 ENGINE_PORT=18787 MERCHANT_PORT=18788 MODE=mock MOCK_LLM=1 ENGINE_STATE_FILE="$W/data/engine-state.json" MERCHANT_STATE_FILE="$W/data/merchant-state.json"
( cd "$W" && node engine/src/server.js > "$W/log.txt" 2>&1 ) & PID=$!
for i in $(seq 1 30); do curl -sf "localhost:18787/api/health" >/dev/null 2>&1 && break; sleep 0.3; done
echo "--- HEALTHCHECK command from the Dockerfile:"
node -e "fetch('http://127.0.0.1:'+(process.env.PORT||process.env.ENGINE_PORT)+'/api/health').then(r=>{console.log('exit',r.ok?0:1);process.exit(r.ok?0:1)}).catch(()=>process.exit(1))"
curl -s localhost:18787/api/health; echo
R=$(curl -s -X POST localhost:18787/api/agent/runs -H 'content-type: application/json' -d '{"owner":"0x2222222222222222222222222222222222222222","merchantUrl":"http://127.0.0.1:18788","resource":"price-feed","hostile":false}')
echo "$R"; sleep 5
curl -s localhost:18787/api/agent/runs/run-0001 | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const r=JSON.parse(s);console.log(r.status, r.result?.paymentStatus, r.steps.map(x=>x.kind).join(' '))})"
echo "--- startup log:"; sed 's/^[0-9T:.Z-]* //' "$W/log.txt" | head -8
ls "$W/data"
