#!/usr/bin/env bash
# Live hash lock test on the second vault. Needs the owner keystore from integration/.env. Sends about 10 small transactions.
#   bash integration/lock-live.sh                      uses config/addresses.v2.json, writes integration/last-lock-run-v2.md
set -euo pipefail
cd "$(dirname "$0")/.."
if [ ! -d engine/node_modules/ethers ]; then (cd engine && npm ci --silent); fi
if [ ! -d sdk/node_modules/ethers ]; then (cd sdk && npm ci --silent); fi
ln -sfn ../engine/node_modules integration/node_modules
exec node integration/src/lock-live.mjs "$@"
