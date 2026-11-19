#!/usr/bin/env python3
"""Write a minimal solc standard JSON input for the two Parapet contracts.

    python3 contracts/script/make-standard-input.py            # writes contracts/verify/standard-input.json

Use it for the explorer's "Standard JSON input" upload when forge verify-contract cannot be used.
It follows the imports of contracts/src/PayeeRegistry.sol and contracts/src/AllowanceVault.sol,
and keeps only those files (no tests, no forge-std). Settings match foundry.toml:
solc 0.8.26, evm shanghai, optimizer on with 200 runs, bytecodeHash none.
Standard library only, no network.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(".")
REMAPS = {"@openzeppelin/": "contracts/lib/openzeppelin-contracts/"}
ENTRY = ["contracts/src/PayeeRegistry.sol", "contracts/src/AllowanceVault.sol"]
IMPORT_RE = re.compile(r'^\s*import\s+(?:[^"\']*?from\s+)?["\']([^"\']+)["\']', re.M)


def real_path(key):
    for prefix, target in REMAPS.items():
        if key.startswith(prefix):
            return target + key[len(prefix):]
    return key


def norm(path):
    parts = []
    for p in path.split("/"):
        if p == "..":
            parts.pop()
        elif p not in (".", ""):
            parts.append(p)
    return "/".join(parts)


def main():
    sources = {}
    queue = list(ENTRY)
    while queue:
        key = queue.pop()
        if key in sources:
            continue
        path = ROOT / real_path(key)
        if not path.exists():
            sys.exit(f"missing source: {key} ({path}). Run bash contracts/install-deps.sh")
        text = path.read_text()
        sources[key] = {"content": text}
        for imp in IMPORT_RE.findall(text):
            if imp.startswith("."):
                imp = norm(str(Path(key).parent / imp))
            queue.append(imp)

    doc = {
        "language": "Solidity",
        "sources": dict(sorted(sources.items())),
        "settings": {
            "optimizer": {"enabled": True, "runs": 200},
            "evmVersion": "shanghai",
            "metadata": {"bytecodeHash": "none"},
            "outputSelection": {"*": {"*": ["abi", "evm.bytecode", "evm.deployedBytecode", "metadata"]}},
        },
    }
    out = ROOT / "contracts/verify/standard-input.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(doc, indent=2) + "\n")
    print(f"wrote {out} with {len(sources)} source files:")
    for k in sorted(sources):
        print("  " + k)


if __name__ == "__main__":
    main()
