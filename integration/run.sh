#!/usr/bin/env bash
# One command: local chain (anvil, shanghai), real contracts, real engine and merchant, table of PASS or FAIL.
#   bash integration/run.sh            run every case
#   bash integration/run.sh C07 C09    run only these cases
# Needs: Foundry (forge, anvil), Node 20 or newer, npm. Test networks and fake data only, no real keys.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.foundry/bin:$HOME/.local/bin:$PATH"
for t in forge anvil node npm; do command -v "$t" >/dev/null || { echo "missing tool: $t"; exit 2; }; done
[ -d contracts/lib/openzeppelin-contracts ] || bash contracts/install-deps.sh
[ -d engine/node_modules/ethers ] || (cd engine && npm ci --silent)
# The integration code uses the engine's single ethers install, so there is one ethers in the process.
ln -sfn ../engine/node_modules integration/node_modules
forge build --quiet
pkill -f "anvil --port 18545" 2>/dev/null || true
exec node integration/src/main.mjs "$@"
