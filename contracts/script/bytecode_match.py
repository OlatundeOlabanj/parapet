#!/usr/bin/env python3
"""Compare the code deployed at an address with the local build of a contract.

Used by contracts/script/verify-bytecode.sh. Prints MATCH or MISMATCH and exits 0 or 1.

How the comparison works
1. on chain  = `cast code <address>`                       (runtime bytecode)
2. local     = `forge inspect <Contract> deployedBytecode` (what the compiler produced)
3. Immutables. solidity leaves a 32 byte zero hole wherever the code reads an immutable variable
   and the constructor fills it at deploy time. The artifact lists the holes (immutableReferences).
   Each hole must be zero in the local code, and on chain it must hold one of the values given with
   --allow-immutable (for the vault: token() and registry() read from the chain). Holes are then
   masked on both sides before the rest is compared byte for byte.
4. Metadata tail. The compiler appends a CBOR block at the end of the code (its last two bytes give
   its length). With bytecode_hash = "none" in foundry.toml it holds only the solc version, so on a
   correct build it is identical too. If everything before the tail matches but the tail differs
   (for example a different solc patch version or a metadata hash setting), the result is
   "MATCH (metadata tail differs)": the executable code is identical, only the trailing data is not.
   Use --strict-metadata to treat that as a failure.
Standard library only.
"""
import argparse
import json
import subprocess
import sys


def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        print(f"error running {' '.join(cmd)}:\n{r.stderr.strip()}", file=sys.stderr)
        sys.exit(2)
    return r.stdout.strip()


def hexbytes(s):
    s = s.strip().lower()
    if s.startswith("0x"):
        s = s[2:]
    return bytearray.fromhex(s)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--name", required=True, help="contract name, e.g. AllowanceVault")
    ap.add_argument("--address", required=True)
    ap.add_argument("--rpc", required=True)
    ap.add_argument("--artifact", required=True, help="path to the forge artifact json (for immutableReferences)")
    ap.add_argument("--allow-immutable", action="append", default=[], help="address an immutable slot may hold")
    ap.add_argument("--allow-word", action="append", default=[], help="32 byte value (hex) an immutable slot may hold, for example the chain id or the EIP-712 domain separator")
    ap.add_argument("--strict-metadata", action="store_true")
    a = ap.parse_args()

    onchain = hexbytes(run(["cast", "code", a.address, "--rpc-url", a.rpc]))
    local = hexbytes(run(["forge", "inspect", a.name, "deployedBytecode"]))
    refs = json.load(open(a.artifact))["deployedBytecode"].get("immutableReferences", {})

    print(f"{a.name} at {a.address}")
    print(f"  on chain: {len(onchain)} bytes   local build: {len(local)} bytes")
    if len(onchain) == 0:
        print("  MISMATCH: no code at that address")
        return 1

    def split_tail(code):
        n = int.from_bytes(code[-2:], "big") + 2  # CBOR block length plus its 2 length bytes
        return n if 2 < n < len(code) else 0

    tail_c, tail_l = split_tail(onchain), split_tail(local)
    if len(onchain) - tail_c != len(local) - tail_l:
        print(f"  MISMATCH: executable part has a different length ({len(onchain) - tail_c} vs {len(local) - tail_l} bytes)")
        return 1

    allowed = {bytes(32 - 20) + bytes.fromhex(x.lower().replace("0x", "")) for x in a.allow_immutable}
    for w in a.allow_word:
        b = bytes.fromhex(w.lower().replace("0x", ""))
        allowed.add(bytes(32 - len(b)) + b)
    slots = sorted((r["start"], r["length"]) for v in refs.values() for r in v)
    for start, length in slots:
        l_slot = bytes(local[start:start + length])
        c_slot = bytes(onchain[start:start + length])
        if any(l_slot):
            print(f"  MISMATCH: local immutable hole at byte {start} is not zero")
            return 1
        if c_slot not in allowed:
            print(f"  MISMATCH: immutable slot at byte {start} holds 0x{c_slot.hex()} which is not an expected value (token, registry, chain id or domain separator)")
            return 1
        onchain[start:start + length] = bytes(length)  # mask on chain (local is already zero)
    if slots:
        print(f"  immutable slots: {len(slots)}, all hold an expected value (masked for the comparison)")
    else:
        print("  immutable slots: none")

    body_c, body_l = onchain[: len(onchain) - tail_c], local[: len(local) - tail_l]
    meta_c, meta_l = bytes(onchain[len(onchain) - tail_c:]), bytes(local[len(local) - tail_l:])
    if body_c == body_l and meta_c == meta_l:
        print(f"  metadata tail ({tail_l} bytes): identical, 0x{meta_l.hex()}")
        print("  MATCH")
        return 0
    if body_c == body_l:
        print("  metadata tail differs:")
        print(f"    on chain ({tail_c} bytes): 0x{meta_c.hex()}")
        print(f"    local    ({tail_l} bytes): 0x{meta_l.hex()}")
        if a.strict_metadata:
            print("  MISMATCH (strict metadata)")
            return 1
        print("  MATCH (metadata tail differs, executable code is identical)")
        return 0
    body_c, body_l = bytes(body_c), bytes(body_l)
    first = next(i for i in range(len(body_l)) if body_c[i] != body_l[i])
    print(f"  MISMATCH: first differing byte at offset {first} of {len(body_l)}")
    return 1


if __name__ == "__main__":
    sys.exit(main())
