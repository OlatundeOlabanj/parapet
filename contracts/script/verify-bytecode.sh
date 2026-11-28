#!/usr/bin/env bash
# Bytecode match proof. Anyone can run it, no key and no explorer needed, only a read-only RPC.
# It compares the code deployed on chain with a fresh local build of this repo.
#
#   bash contracts/script/verify-bytecode.sh
#   bash contracts/script/verify-bytecode.sh --registry 0x... --vault 0x... --rpc https://...
#   make -C contracts verify-bytecode
#
# Defaults come from config/addresses.json. RPC_URL in the environment overrides the config.
# Prints MATCH or MISMATCH per contract and exits 0 only if both match.
# Run it from the commit listed in docs/DEPLOYMENTS.md, on a clean tree, after
# `bash contracts/install-deps.sh`. How the comparison treats immutables and the metadata tail
# is explained at the top of contracts/script/bytecode_match.py.
set -uo pipefail
cd "$(dirname "$0")/../.."

CFG=config/addresses.json
REGISTRY=""; VAULT=""; RPC="${RPC_URL:-}"; EXTRA=()
while [ $# -gt 0 ]; do
  case "$1" in
    --registry) REGISTRY="$2"; shift 2;;
    --vault) VAULT="$2"; shift 2;;
    --rpc) RPC="$2"; shift 2;;
    --strict-metadata) EXTRA+=(--strict-metadata); shift;;
    *) echo "unknown argument $1" >&2; exit 2;;
  esac
done
cfgval() { python3 -c "import json; d=json.load(open('$CFG')); print($1 or '')"; }
[ -n "$REGISTRY" ] || REGISTRY="$(cfgval "d['contracts']['PayeeRegistry']['address']")"
[ -n "$VAULT" ]    || VAULT="$(cfgval "d['contracts']['AllowanceVault']['address']")"
[ -n "$RPC" ]      || RPC="$(cfgval "d['network']['rpc']")"
if [ -z "$REGISTRY" ] || [ -z "$VAULT" ]; then
  echo "No deployed addresses in $CFG yet. Pass --registry and --vault, or deploy first (contracts/DEPLOY.md)." >&2
  exit 2
fi

echo "repo commit: $(git rev-parse HEAD)$( [ -n "$(git status --porcelain contracts/src foundry.toml)" ] && echo '  (WARNING: uncommitted changes in contracts/src or foundry.toml)' )"
echo "build: $(grep -E '^solc|^evm_version|^optimizer_runs|^bytecode_hash' foundry.toml | tr -d ' ' | tr '\n' ' ')"
echo "rpc: $RPC   chain id: $(cast chain-id --rpc-url "$RPC" 2>&1 | head -1)"
forge build >/dev/null 2>&1 || { echo "forge build failed. Run: bash contracts/install-deps.sh"; exit 2; }

OUT=contracts/out
TOKEN="$(cast call "$VAULT" 'token()(address)' --rpc-url "$RPC" 2>/dev/null)"
VREG="$(cast call "$VAULT" 'registry()(address)' --rpc-url "$RPC" 2>/dev/null)"
# The vault also keeps its chain id and its EIP-712 domain separator as immutables (payBySig, T1.14). Both are
# computed here from the public inputs, not read back from the vault, so a wrong value in the code is caught.
CHAIN_ID="$(cast chain-id --rpc-url "$RPC" 2>/dev/null | head -1)"
CHAIN_WORD="$(printf '%064x' "$CHAIN_ID")"
DS_TYPEHASH="$(cast keccak 'EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)')"
DS="$(cast keccak "$(cast abi-encode 'f(bytes32,bytes32,bytes32,uint256,address)' "$DS_TYPEHASH" "$(cast keccak 'Parapet')" "$(cast keccak '1')" "$CHAIN_ID" "$VAULT")")"
fail=0
echo
python3 contracts/script/bytecode_match.py --name PayeeRegistry --address "$REGISTRY" --rpc "$RPC" \
  --artifact "$OUT/PayeeRegistry.sol/PayeeRegistry.json" "${EXTRA[@]}" || fail=1
echo
python3 contracts/script/bytecode_match.py --name AllowanceVault --address "$VAULT" --rpc "$RPC" \
  --artifact "$OUT/AllowanceVault.sol/AllowanceVault.json" --allow-immutable "$TOKEN" --allow-immutable "$VREG" --allow-word "$CHAIN_WORD" --allow-word "$DS" "${EXTRA[@]}" || fail=1
echo
if [ -n "$VREG" ] && [ "$(echo "$VREG" | tr 'A-F' 'a-f')" != "$(echo "$REGISTRY" | tr 'A-F' 'a-f')" ]; then
  echo "NOTE: the vault points at registry $VREG, not at $REGISTRY"; fail=1
fi
echo "vault.token()    = $TOKEN"
echo "vault.registry() = $VREG"
[ $fail -eq 0 ] && echo "RESULT: MATCH for both contracts" || echo "RESULT: NOT A MATCH"
exit $fail
