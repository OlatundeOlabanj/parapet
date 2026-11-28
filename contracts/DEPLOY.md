# Deploy Parapet (owner commands)

Run these on your own machine. The builder sandbox cannot reach `https://rpc-test.qday.info`, so nothing here has been run against chain 44005 by a builder. A local rehearsal on anvil passed (see the T1.7 pull request).

You need Foundry (`foundryup`) and a little tQDAY on the deployer address for gas (QDay faucet).

## 0. One time setup

```bash
# Store the deployer key in an encrypted keystore. Paste the key when asked. Nothing goes in shell history.
cast wallet import parapet-deployer --interactive

export RPC_URL=https://rpc-test.qday.info
export TOKEN_ADDRESS=0x456569838f1d43009A91ebA4263147Afd7233483   # tUSD8
export DEPLOYER_ADDRESS=<the address of that key>

bash contracts/install-deps.sh
forge build
make -C contracts check-opcodes     # run this before EVERY deploy, it must print OK
```

The target chain runs the Shanghai EVM (INTERFACES.md section 1.3), so `foundry.toml` has `evm_version = "shanghai"`. Cancun opcodes (MCOPY, TSTORE, TLOAD, blob opcodes) deploy and then fail with `invalid opcode`. `check-opcodes` fails if any artifact has one or was compiled for another EVM version.

Check the chain and your gas balance first:

```bash
cast chain-id --rpc-url $RPC_URL          # expect 44005
cast balance $DEPLOYER_ADDRESS --rpc-url $RPC_URL
cast gas-price --rpc-url $RPC_URL         # note this number for the gas table
```

## 1. Smoke test deploy (do this first)

Deploys a trivial contract and calls `ping()` once. It proves the `shanghai` target is accepted and that legacy (type 0) transactions work.

```bash
forge script contracts/script/SmokeDeploy.s.sol \
  --rpc-url $RPC_URL --account parapet-deployer --sender $DEPLOYER_ADDRESS --legacy --broadcast
```

Report back: the full output, the SmokePing address, and whether the transaction shows as successful on `https://explorer-test.qday.info`.

QDay's own tools send legacy (type 0) transactions, so every command here uses `--legacy`. If it fails with a fee error, report the exact text and do not try other flags first. If it fails with an invalid opcode style error, tell the controller. Do not change `evm_version` yourself.

## 2. Real deploy (only after the smoke test passed)

```bash
WRITE_DEPLOYMENT_FILE=true forge script contracts/script/Deploy.s.sol \
  --rpc-url $RPC_URL --account parapet-deployer --sender $DEPLOYER_ADDRESS --legacy --broadcast
```

Environment names the script reads: `TOKEN_ADDRESS` (required), `EXPECTED_CHAIN_ID` (default 44005), `WRITE_DEPLOYMENT_FILE` (optional). It refuses to run on the wrong chain or if the token address has no code.

Outputs:

- Console: the PayeeRegistry and AllowanceVault addresses.
- `contracts/deployments/44005.json`: addresses (git tracked on purpose, no secrets in it).
- `broadcast/Deploy.s.sol/44005/run-latest.json`: transactions and block numbers (git ignored).

Then check on chain:

```bash
cast call <VAULT> "token()(address)" --rpc-url $RPC_URL      # equals TOKEN_ADDRESS
cast call <VAULT> "registry()(address)" --rpc-url $RPC_URL   # equals the registry address
```

Local rehearsal gas (anvil with `--hardfork shanghai`, legacy transactions, optimizer 200): PayeeRegistry 264,084 gas, AllowanceVault 1,901,273 gas.

Never commit `.env`, a keystore, or a private key. The repo only has `contracts/.env.example` with fake values.

## 3. Put the addresses in the repo (T1.8)

Run this on the SAME clean checkout you deployed from, so the commit recorded in `docs/DEPLOYMENTS.md` is the deployed one. From the repo root:

```bash
python3 contracts/script/update-addresses.py --dry-run   # look at the result first
python3 contracts/script/update-addresses.py             # writes config/addresses.json
python3 contracts/script/write-deployments.py            # writes docs/DEPLOYMENTS.md
git checkout -b acc1/t1-8-addresses
git add config/addresses.json contracts/deployments/44005.json docs/DEPLOYMENTS.md
git commit -m "Add deployed addresses and deploy blocks for chain 44005"
```

Open a pull request into `main`. `update-addresses.py` reads `contracts/deployments/44005.json` and `broadcast/Deploy.s.sol/44005/run-latest.json`, checks that both contracts have a successful receipt, and updates only `address`, `deployBlock` and `deployTx` for PayeeRegistry and AllowanceVault. Then open both addresses on `https://explorer-test.qday.info/address/<ADDRESS>` and confirm they show contract code.

## 4. Prove the deployed code is ours (T1.9)

QDay says explorer source verification does not work yet, so the proof is a bytecode match. It needs only a read-only RPC:

```bash
make -C contracts verify-bytecode        # same as: bash contracts/script/verify-bytecode.sh
```

Expected last line: `RESULT: MATCH for both contracts`. Paste the full output into the pull request. What the script does with immutables and the metadata tail is explained in `docs/DEPLOYMENTS.md` and at the top of `contracts/script/bytecode_match.py`.

Then try the explorer once, as the controller asked, and report the exact output whether it works or not:

```bash
bash contracts/script/verify.sh
```

If it fails, that is expected. The fallback is the explorer's "Solidity (Standard JSON input)" form with `contracts/verify/standard-input.json` (the script writes it), compiler `v0.8.26+commit.8a97fa7a`, EVM version `shanghai`, optimizer on with 200 runs, and for the vault the constructor arguments the script printed.

tUSD8 itself is the organisers' proxy and is not ours to verify.

## 7. Second vault with the hash lock, plus PayeeKeys (28 Nov 2026)

Reuses the existing PayeeRegistry and tUSD8. Leaves the first vault and its history untouched. Rehearsed on a local anvil with chain id 44005; not yet run on the testnet.

```bash
export RPC_URL=https://rpc-test.qday.info
export TOKEN_ADDRESS=0x456569838f1d43009A91ebA4263147Afd7233483
export REGISTRY_ADDRESS=0xF756983908E96f4EcAb19DB22338290FaFCE83bF
export CHANGE_DELAY=120   # 2 minutes, testnet demo only; production default is 172800 (48 h)
export DEPLOYER_ADDRESS=<the address of the parapet-deployer key>

make -C contracts check-opcodes     # must print OK
forge script contracts/script/DeployVault.s.sol \
  --rpc-url $RPC_URL --account parapet-deployer --sender $DEPLOYER_ADDRESS --legacy --broadcast
```

Then copy the two addresses and the blocks from `contracts/broadcast/DeployVault.s.sol/44005/run-latest.json` into `config/addresses.json` and verify the source on the explorer (`contracts/verify.sh`).
