#!/usr/bin/env bash
# Writes the contract ABIs the other accounts copy from, straight from the compiled artifacts.
#   bash contracts/script/export-abi.sh            write contracts/abi/*
#   bash contracts/script/export-abi.sh --check    fail if the committed files are out of date
# Files: AllowanceVault.json, PayeeRegistry.json (JSON ABI), AllowanceVault.human.txt (one line per entry, the
# format engine, sdk and web use), payment-intent.eip712.json (the typed data definition for payBySig).
# Needs: forge, python3, node, and engine/node_modules (npm ci in engine/) for ethers.
set -euo pipefail
cd "$(dirname "$0")/../.."
mode="${1:-write}"
forge build --quiet
out="$(mktemp -d)"
python3 - "$out" <<'PY'
import json, sys
out = sys.argv[1]
for name, sol in (("AllowanceVault", "AllowanceVault"), ("PayeeRegistry", "PayeeRegistry")):
    abi = json.load(open(f"contracts/out/{sol}.sol/{name}.json"))["abi"]
    # stable order so a diff only shows real changes: kind, then name, then the input types
    def key(e):
        return (e["type"], e.get("name", ""), json.dumps(e.get("inputs", []), sort_keys=True))
    json.dump(sorted(abi, key=key), open(f"{out}/{name}.json", "w"), indent=2)
    open(f"{out}/{name}.json", "a").write("\n")
PY
node --input-type=module -e "
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
const require = createRequire(new URL('file://' + process.cwd() + '/engine/package.json'));
const { Interface } = require('ethers');
for (const name of ['AllowanceVault', 'PayeeRegistry']) {
  const abi = JSON.parse(readFileSync('$out/' + name + '.json', 'utf8'));
  const lines = new Interface(abi).format(false).map((l) => l.replace(/^function /, 'function ')).sort();
  writeFileSync('$out/' + name + '.human.txt', lines.join('\n') + '\n');
}
"
cat > "$out/payment-intent.eip712.json" <<'JSON'
{
  "primaryType": "PaymentIntent",
  "domain": { "name": "Parapet", "version": "1", "chainId": "<the chain id, 44005 on the QDay testnet>", "verifyingContract": "<the AllowanceVault address>" },
  "types": {
    "PaymentIntent": [
      { "name": "owner", "type": "address" },
      { "name": "payee", "type": "address" },
      { "name": "amount", "type": "uint128" },
      { "name": "payeeNameHash", "type": "bytes32" },
      { "name": "invoiceId", "type": "bytes32" },
      { "name": "reasonHash", "type": "bytes32" },
      { "name": "idempotencyKey", "type": "bytes32" },
      { "name": "deadline", "type": "uint256" }
    ]
  },
  "typeString": "PaymentIntent(address owner,address payee,uint128 amount,bytes32 payeeNameHash,bytes32 invoiceId,bytes32 reasonHash,bytes32 idempotencyKey,uint256 deadline)",
  "note": "Sign with ethers: wallet.signTypedData(domain, types, value). The signature must be 65 bytes (r, s, v) with a low s value. A vector made this way is checked in contracts/test/PayBySig.t.sol (test_vector_ethersDomainDigestAndSignature)."
}
JSON
if [ "$mode" = "--check" ]; then
  bad=0
  for f in AllowanceVault.json PayeeRegistry.json AllowanceVault.human.txt payment-intent.eip712.json; do
    cmp -s "$out/$f" "contracts/abi/$f" || { echo "OUT OF DATE: contracts/abi/$f"; bad=1; }
  done
  [ $bad -eq 0 ] && echo "contracts/abi is current" || { echo "run: bash contracts/script/export-abi.sh"; exit 1; }
else
  mkdir -p contracts/abi
  cp "$out"/AllowanceVault.json "$out"/PayeeRegistry.json "$out"/AllowanceVault.human.txt "$out"/payment-intent.eip712.json contracts/abi/
  echo "wrote contracts/abi: $(wc -l < contracts/abi/AllowanceVault.human.txt) vault entries"
fi
