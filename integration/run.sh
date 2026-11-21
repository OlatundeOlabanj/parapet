#!/usr/bin/env bash
# One command: the real engine and merchant against the real contracts, table of PASS or FAIL.
#   bash integration/run.sh                 local chain (anvil, shanghai), deploys everything, ~4 minutes
#   bash integration/run.sh C07 C09         only these cases
#   bash integration/run.sh --live          the deployed contracts on QDay (chain 44005), tiny amounts,
#                                           writes integration/last-live-run.md. See integration/README.md
#   bash integration/run.sh --live --preflight-only    checks only, sends nothing
# Needs: Foundry (forge, plus anvil for the local mode), Node 20 or newer, npm.
# Local mode: test networks and fake data only, no real keys. Live mode: a keystore for the owner, see README.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.foundry/bin:$HOME/.local/bin:$PATH"
need="forge node npm"
live=0
for a in "$@"; do [ "$a" = "--live" ] && live=1; done
[ $live -eq 0 ] && need="$need anvil"
for t in $need; do command -v "$t" >/dev/null || { echo "missing tool: $t"; exit 2; }; done
[ -d contracts/lib/openzeppelin-contracts ] || bash contracts/install-deps.sh
# Install the engine's packages if they are missing or older than its lockfile (it also links ./sdk).
if [ ! -d engine/node_modules/ethers ] || [ engine/package-lock.json -nt engine/node_modules/.package-lock.json ]; then
  (cd engine && npm ci --silent)
fi
# The integration code uses the engine's single ethers install, so there is one ethers in the process.
ln -sfn ../engine/node_modules integration/node_modules
forge build --quiet
[ $live -eq 0 ] && { pkill -f "anvil --port 18545" 2>/dev/null || true; }
exec node integration/src/main.mjs "$@"
