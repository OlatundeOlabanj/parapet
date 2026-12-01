#!/usr/bin/env bash
# Read only. Re-reads every transaction in integration/last-corpus-run-v2.json from the chain and checks the revert reason or event
# matches the report. No key, no wallet, sends nothing. Exit 0 only if every row matches.
#   bash integration/corpus-rerun.sh                  [--report FILE] [--rpc URL] [--strict]
set -euo pipefail
cd "$(dirname "$0")/.."
if [ ! -d engine/node_modules/ethers ]; then (cd engine && npm ci --silent); fi
if [ ! -d sdk/node_modules/ethers ]; then (cd sdk && npm ci --silent); fi
ln -sfn ../engine/node_modules integration/node_modules
exec node integration/src/corpus-rerun.mjs "$@"
