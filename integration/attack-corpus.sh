#!/usr/bin/env bash
# The attack corpus against vault v2 (100+ hostile attempts, each mined and classified). Run by the OWNER, once, with the owner keystore.
#   bash integration/attack-corpus.sh --preflight-only     checks everything, sends nothing
#   bash integration/attack-corpus.sh                      the run, writes integration/last-corpus-run-v2.md and .json
# Needs Node 20 or newer and npm. Reads OWNER_KEYSTORE, AGENT_PRIVATE_KEY (and optionally OWNER_KEYSTORE_PASSWORD_FILE) from integration/.env.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ ! -d engine/node_modules/ethers ]; then (cd engine && npm ci --silent); fi
if [ ! -d sdk/node_modules/ethers ]; then (cd sdk && npm ci --silent); fi
ln -sfn ../engine/node_modules integration/node_modules
exec node integration/src/attack-corpus.mjs "$@"
