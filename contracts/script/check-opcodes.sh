#!/usr/bin/env bash
# Run before every deploy. Fails if anything could contain an opcode the Aevum testnet (Shanghai) lacks.
#   bash contracts/script/check-opcodes.sh        or        make -C contracts check-opcodes
# 1. foundry.toml says shanghai
# 2. forge build
# 3. tools/check-opcodes.mjs on the deployed bytecode of every artifact
# 4. creation bytecode scan and a check that every artifact was compiled for shanghai
set -euo pipefail
cd "$(dirname "$0")/../.."

grep -q '^evm_version = "shanghai"' foundry.toml || { echo "FAIL: foundry.toml evm_version is not shanghai"; exit 1; }
forge build >/dev/null
echo "== deployed bytecode (tools/check-opcodes.mjs)"
node tools/check-opcodes.mjs contracts/out
echo "== creation bytecode and evmVersion metadata"
node contracts/script/check-creation-opcodes.mjs contracts/out
echo "OK: no Cancun-only opcodes, everything compiled for shanghai"
