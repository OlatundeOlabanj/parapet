#!/usr/bin/env bash
# Installs the two Solidity dependencies into contracts/lib (git ignored).
# Run from the repo root: bash contracts/install-deps.sh
set -euo pipefail
mkdir -p contracts/lib
[ -d contracts/lib/openzeppelin-contracts ] || git clone --depth 1 --branch v5.1.0 https://github.com/OpenZeppelin/openzeppelin-contracts.git contracts/lib/openzeppelin-contracts
[ -d contracts/lib/forge-std ] || git clone --depth 1 --branch v1.9.7 https://github.com/foundry-rs/forge-std.git contracts/lib/forge-std
echo "dependencies ready"
