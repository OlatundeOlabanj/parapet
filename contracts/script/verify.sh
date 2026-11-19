#!/usr/bin/env bash
# Try to verify PayeeRegistry and AllowanceVault on the QDay Blockscout explorer.
# Run from the repo root after config/addresses.json holds the deployed addresses (T1.8).
#
#   bash contracts/script/verify.sh            # tries forge verify-contract for both
#   bash contracts/script/verify.sh --json     # only writes the standard JSON input files for manual upload
#
# Env names (all optional, defaults shown):
#   VERIFIER_URL   https://explorer-test.qday.info/api/
#   CHAIN_ID       44005
# No secrets are used. Blockscout needs no API key.
set -uo pipefail

VERIFIER_URL="${VERIFIER_URL:-https://explorer-test.qday.info/api/}"
CHAIN_ID="${CHAIN_ID:-44005}"
CFG="config/addresses.json"
OUTDIR="contracts/verify"

addr() { python3 -c "import json,sys; v=json.load(open('$CFG'))['contracts']['$1']['address']; print(v or '')"; }

REGISTRY="$(addr PayeeRegistry)"
VAULT="$(addr AllowanceVault)"
TOKEN="$(addr tUSD8)"
if [ -z "$REGISTRY" ] || [ -z "$VAULT" ]; then
  echo "config/addresses.json has no deployed addresses yet. Deploy first (contracts/DEPLOY.md)." >&2
  exit 2
fi

# Standard JSON input: the fallback for the explorer's "Standard JSON input" upload form.
# Built offline from the two contracts and their imports only.
python3 contracts/script/make-standard-input.py || exit 1
echo "Upload $OUTDIR/standard-input.json on the explorer, contract name PayeeRegistry or AllowanceVault"
echo "compiler v0.8.26+commit.8a97fa7a, evm shanghai, optimizer on, 200 runs"
echo "vault constructor args (token, registry): $(cast abi-encode 'constructor(address,address)' "$TOKEN" "$REGISTRY")"
[ "${1:-}" = "--json" ] && exit 0

COMMON=(--chain-id "$CHAIN_ID" --verifier blockscout --verifier-url "$VERIFIER_URL"
        --compiler-version v0.8.26+commit.8a97fa7a --evm-version shanghai --num-of-optimizations 200 --watch)

echo "== PayeeRegistry $REGISTRY"
forge verify-contract "$REGISTRY" contracts/src/PayeeRegistry.sol:PayeeRegistry "${COMMON[@]}"
echo "exit code: $?"

echo "== AllowanceVault $VAULT"
ARGS="$(cast abi-encode 'constructor(address,address)' "$TOKEN" "$REGISTRY")"
forge verify-contract "$VAULT" contracts/src/AllowanceVault.sol:AllowanceVault "${COMMON[@]}" --constructor-args "$ARGS"
echo "exit code: $?"
