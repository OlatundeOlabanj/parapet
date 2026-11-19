#!/usr/bin/env bash
# One command: start a local chain, run the end to end example, stop the chain.
# From the repo root:  bash contracts/examples/run-local.sh
# Needs Foundry (forge, anvil). Dependencies: bash contracts/install-deps.sh
set -euo pipefail
command -v forge >/dev/null && command -v anvil >/dev/null || { echo "Install Foundry first: https://getfoundry.sh"; exit 1; }
[ -d contracts/lib/openzeppelin-contracts ] || bash contracts/install-deps.sh

anvil --chain-id 31337 --hardfork shanghai --silent &
ANVIL_PID=$!
trap 'kill $ANVIL_PID 2>/dev/null || true' EXIT
for _ in $(seq 1 30); do cast chain-id --rpc-url http://127.0.0.1:8545 >/dev/null 2>&1 && break; sleep 0.5; done

# The signing keys come from the public anvil mnemonic inside the script. Nothing secret is used.
OUT="$(forge script contracts/examples/EndToEnd.s.sol --rpc-url http://127.0.0.1:8545 --broadcast -vv 2>&1)"
echo "$OUT" | grep -v -E "^(Compiler|Solc|Warning|note)|^\s*$|Script ran|Chain 31337|Estimated|Paid:|ONCHAIN|Transactions saved|Sensitive values|^##|^====="

# Read the result back from the chain itself, not from the script log.
VAULT="$(echo "$OUT" | sed -n 's/^ *vault \(0x[0-9a-fA-F]\{40\}\)$/\1/p' | head -1)"
OWNER="$(cast wallet address --mnemonic "test test test test test test test test test test test junk" --mnemonic-index 1)"
echo "== read back from the chain (cast)"
echo "vault.balanceOf(owner) = $(cast call "$VAULT" 'balanceOf(address)(uint256)' "$OWNER" --rpc-url http://127.0.0.1:8545)"
