#!/usr/bin/env python3
"""Write the deployed addresses and deploy blocks into config/addresses.json.

Run from the repo root after `forge script contracts/script/Deploy.s.sol ... --broadcast`:

    python3 contracts/script/update-addresses.py

Inputs (both produced by the deploy):
    contracts/deployments/<chainId>.json          addresses (checksummed by forge)
    broadcast/Deploy.s.sol/<chainId>/run-latest.json   transaction hashes and block numbers

It checks the chain id, checks that both contracts appear in the broadcast with a mined
receipt, then updates only these fields: address, deployBlock, deployTx for PayeeRegistry
and AllowanceVault. Nothing else in the file is touched. No secrets are read or written.
Standard library only.
"""
import argparse
import json
import sys
from pathlib import Path


def die(msg):
    print("error: " + msg, file=sys.stderr)
    sys.exit(1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default="config/addresses.json")
    ap.add_argument("--chain-id", type=int, default=None, help="default: chainId in the config file (44005)")
    ap.add_argument("--deployments-dir", default="contracts/deployments")
    ap.add_argument("--broadcast-dir", default="broadcast/Deploy.s.sol")
    ap.add_argument("--dry-run", action="store_true", help="print the result, do not write the file")
    args = ap.parse_args()

    cfg_path = Path(args.config)
    cfg = json.loads(cfg_path.read_text())
    chain_id = args.chain_id or cfg["network"]["chainId"]
    if chain_id != cfg["network"]["chainId"] and args.chain_id is None:
        die("chain id mismatch")

    dep_path = Path(args.deployments_dir) / f"{chain_id}.json"
    run_path = Path(args.broadcast_dir) / str(chain_id) / "run-latest.json"
    if not dep_path.exists():
        die(f"{dep_path} not found. Run the deploy with WRITE_DEPLOYMENT_FILE=true first.")
    if not run_path.exists():
        die(f"{run_path} not found. Run the deploy with --broadcast first.")

    dep = json.loads(dep_path.read_text())
    run = json.loads(run_path.read_text())
    if int(dep["chainId"]) != chain_id:
        die("chainId inside the deployments file does not match")

    # Index the mined creations by address.
    receipts = {r["transactionHash"].lower(): r for r in run.get("receipts", [])}
    created = {}
    for tx in run.get("transactions", []):
        if tx.get("transactionType") == "CREATE" and tx.get("contractAddress"):
            created[tx["contractAddress"].lower()] = tx

    out = {}
    for name in ("PayeeRegistry", "AllowanceVault"):
        addr = dep[name]
        tx = created.get(addr.lower())
        if tx is None:
            die(f"{name} {addr} not found among the CREATE transactions in {run_path}")
        rc = receipts.get(tx["hash"].lower())
        if rc is None:
            die(f"no receipt for the {name} deployment transaction {tx['hash']}")
        if int(rc["status"], 16) != 1:
            die(f"the {name} deployment transaction failed")
        out[name] = {"address": addr, "deployBlock": int(rc["blockNumber"], 16), "deployTx": tx["hash"]}

    # The vault must have been deployed after the registry it points to.
    if out["AllowanceVault"]["deployBlock"] < out["PayeeRegistry"]["deployBlock"]:
        die("vault block is before registry block, refusing")

    for name, vals in out.items():
        cfg["contracts"][name].update(vals)
    text = json.dumps(cfg, indent=2) + "\n"
    if args.dry_run:
        print(text)
        return
    cfg_path.write_text(text)
    for name, vals in out.items():
        print(f"{name}: {vals['address']} block {vals['deployBlock']} tx {vals['deployTx']}")
    print(f"wrote {cfg_path}")


if __name__ == "__main__":
    main()
