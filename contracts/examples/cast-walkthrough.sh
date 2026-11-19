#!/usr/bin/env bash
# The same flow as EndToEnd.s.sol, by hand with `cast`, so you can see every call an app makes.
# Local anvil only. From the repo root:  bash contracts/examples/cast-walkthrough.sh
set -euo pipefail
export PATH="$HOME/.foundry/bin:$PATH"
RPC=http://127.0.0.1:8545
MN="test test test test test test test test test test test junk"   # the public anvil mnemonic
key() { cast wallet private-key --mnemonic "$MN" --mnemonic-index "$1"; }
DEPLOYER_KEY=$(key 0); OWNER_KEY=$(key 1); AGENT_KEY=$(key 2); PAYEE_KEY=$(key 3)
OWNER=$(cast wallet address --private-key "$OWNER_KEY"); AGENT=$(cast wallet address --private-key "$AGENT_KEY"); PAYEE=$(cast wallet address --private-key "$PAYEE_KEY")

[ -d contracts/lib/openzeppelin-contracts ] || bash contracts/install-deps.sh
anvil --chain-id 31337 --hardfork shanghai --silent & ANVIL=$!; trap 'kill $ANVIL 2>/dev/null || true' EXIT
for _ in $(seq 1 30); do cast chain-id --rpc-url $RPC >/dev/null 2>&1 && break; sleep 0.5; done

echo "== 1. deploy token, registry, vault"
TOKEN=$(forge create contracts/examples/ExampleToken.sol:ExampleToken --rpc-url $RPC --private-key "$DEPLOYER_KEY" --broadcast --json | python3 -c "import sys,json;print(json.load(sys.stdin)['deployedTo'])")
REGISTRY=$(forge create contracts/src/PayeeRegistry.sol:PayeeRegistry --rpc-url $RPC --private-key "$DEPLOYER_KEY" --broadcast --json | python3 -c "import sys,json;print(json.load(sys.stdin)['deployedTo'])")
VAULT=$(forge create contracts/src/AllowanceVault.sol:AllowanceVault --rpc-url $RPC --private-key "$DEPLOYER_KEY" --broadcast --json --constructor-args "$TOKEN" "$REGISTRY" | python3 -c "import sys,json;print(json.load(sys.stdin)['deployedTo'])")
echo "token $TOKEN  registry $REGISTRY  vault $VAULT"

echo "== 2. the payee registers a name (hash of the normalised name)"
NAMEHASH=$(cast keccak "acme data ltd")
cast send "$REGISTRY" "register(bytes32,string)" "$NAMEHASH" "Acme Data Ltd" --rpc-url $RPC --private-key "$PAYEE_KEY" >/dev/null
echo "payeeOf(name) = $(cast call "$REGISTRY" 'payeeOf(bytes32)(address)' "$NAMEHASH" --rpc-url $RPC)"

echo "== 3. owner deposits and sets the agent's rules (daily 3, cap 1, approval above 0.50, 1 day)"
cast send "$TOKEN" "mint(address,uint256)" "$OWNER" 5000000 --rpc-url $RPC --private-key "$OWNER_KEY" >/dev/null
cast send "$TOKEN" "approve(address,uint256)" "$VAULT" 5000000 --rpc-url $RPC --private-key "$OWNER_KEY" >/dev/null
cast send "$VAULT" "deposit(uint256)" 5000000 --rpc-url $RPC --private-key "$OWNER_KEY" >/dev/null
EXPIRY=$(( $(date +%s) + 86400 ))
cast send "$VAULT" "setAgent(address,(uint128,uint128,uint128,uint64))" "$AGENT" "(3000000,1000000,500000,$EXPIRY)" --rpc-url $RPC --private-key "$OWNER_KEY" >/dev/null
cast send "$VAULT" "setPayeeAllowed(address,address,bool)" "$AGENT" "$PAYEE" true --rpc-url $RPC --private-key "$OWNER_KEY" >/dev/null

echo "== 4. the agent pays"
INVOICE=$(cast keccak "invoice-1"); REASON=$(cast keccak "buying the weekly market brief")
KEY1=$(cast keccak "run-0001:step-1"); KEY2=$(cast keccak "run-0001:step-2")
PAYSIG="pay((address,address,uint128,bytes32,bytes32,bytes32,bytes32))"
REQ1="($OWNER,$PAYEE,100000,$NAMEHASH,$INVOICE,$REASON,$KEY1)"
REQ2="($OWNER,$PAYEE,1500000,$NAMEHASH,$INVOICE,$REASON,$KEY2)"
echo "preview of a 0.10 payment (status, reason): $(cast call "$VAULT" 'previewPay(address,(address,address,uint128,bytes32,bytes32,bytes32,bytes32))(uint8,uint8)' "$AGENT" "$REQ1" --rpc-url $RPC | tr '\n' ' ')"
cast send "$VAULT" "$PAYSIG" "$REQ1" --rpc-url $RPC --private-key "$AGENT_KEY" >/dev/null
echo "a 1.50 payment is over the cap. It does not revert, it returns (receiptId, status, reason):"
cast call "$VAULT" "$PAYSIG(bytes32,uint8,uint8)" "$REQ2" --from "$AGENT" --rpc-url $RPC | tr '\n' ' '; echo "   (status 0 = None, reason 8 = ExceedsPerPaymentCap)"
cast send "$VAULT" "$PAYSIG" "$REQ2" --rpc-url $RPC --private-key "$AGENT_KEY" >/dev/null   # emits PaymentBlocked, stores nothing

echo "== 5. read receipts and events"
RID=$(cast call "$VAULT" "receiptIdFor(address,bytes32)(bytes32)" "$OWNER" "$KEY1" --rpc-url $RPC)
echo "receipt of payment 1: $(cast call "$VAULT" 'getReceipt(bytes32)((address,address,address,uint128,uint8,uint64,uint64,bytes32,bytes32,bytes32))' "$RID" --rpc-url $RPC)"
echo "receipt of the blocked payment (status 0 = no receipt): $(cast call "$VAULT" 'getReceipt(bytes32)((address,address,address,uint128,uint8,uint64,uint64,bytes32,bytes32,bytes32))' "$(cast call "$VAULT" 'receiptIdFor(address,bytes32)(bytes32)' "$OWNER" "$KEY2" --rpc-url $RPC)" --rpc-url $RPC | cut -c1-60)..."
echo "events from the vault:"
cast logs --address "$VAULT" --from-block 0 --rpc-url $RPC --json | python3 -c "
import sys,json
names={'$(cast sig-event 'PaymentExecuted(bytes32,address,address,address,uint128,bytes32,bytes32)')':'PaymentExecuted','$(cast sig-event 'PaymentBlocked(address,address,bytes32,address,uint128,uint8,bytes32)')':'PaymentBlocked','$(cast sig-event 'Deposited(address,uint256)')':'Deposited','$(cast sig-event 'AgentSet(address,address,uint128,uint128,uint128,uint64)')':'AgentSet','$(cast sig-event 'PayeeAllowed(address,address,address,bool)')':'PayeeAllowed'}
for l in json.load(sys.stdin): print('  ',names.get(l['topics'][0],l['topics'][0]))"

echo "== 6. balances"
echo "payee got   $(cast call "$TOKEN" 'balanceOf(address)(uint256)' "$PAYEE" --rpc-url $RPC)"
echo "vault holds $(cast call "$VAULT" 'balanceOf(address)(uint256)' "$OWNER" --rpc-url $RPC)"
echo "spent today $(cast call "$VAULT" 'spentToday(address,address)(uint256)' "$OWNER" "$AGENT" --rpc-url $RPC)"
