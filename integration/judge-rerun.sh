#!/usr/bin/env bash
# Read-only check of our last live run. No keys, no wallet, nothing is sent. Needs Node 22 or newer.
#   bash integration/judge-rerun.sh              reads the receipts from https://rpc-test.qday.info
#   bash integration/judge-rerun.sh --rpc URL    another RPC
# Prints MATCH or MISMATCH for each case in the live run log (integration/last-live-run-v2.md for the current vault). Exit 0 only if all match.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ ! -d engine/node_modules/ethers ]; then (cd engine && npm ci --silent); fi
ln -sfn ../engine/node_modules integration/node_modules
exec node integration/src/judge-rerun.mjs "$@"
