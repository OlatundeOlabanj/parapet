#!/usr/bin/env bash
# Installs the two Solidity dependencies into contracts/lib (git ignored), pinned to exact commits.
# Run from the repo root: bash contracts/install-deps.sh
set -euo pipefail
mkdir -p contracts/lib

OZ_TAG=v5.1.0;     OZ_SHA=69c8def5f222ff96f2b5beff05dfba996368aa79
FS_TAG=v1.9.7;     FS_SHA=77041d2ce690e692d6e03cc812b57d1ddaa4d505

fetch() { # dir url tag sha
  if [ ! -d "$1" ]; then git clone --depth 1 --branch "$3" "$2" "$1" 2>&1 | tail -1; fi
  got="$(git -C "$1" rev-parse HEAD)"
  if [ "$got" != "$4" ]; then echo "FAIL: $1 is at $got, expected $4 ($3). Delete the folder and run again." >&2; exit 1; fi
}
fetch contracts/lib/openzeppelin-contracts https://github.com/OpenZeppelin/openzeppelin-contracts.git "$OZ_TAG" "$OZ_SHA"
fetch contracts/lib/forge-std https://github.com/foundry-rs/forge-std.git "$FS_TAG" "$FS_SHA"
echo "dependencies ready (commits verified)"
