# Spike: verifying a payee's ML-DSA-65 statement ON CHAIN (29 Nov 2026)

**Verdict: feasible, as an optional one-off attestation per payee. Not on the payment path.** Nothing here changes `AllowanceVault`, `PayeeRegistry` or `PayeeKeys`. Branch `ctl/pq-onchain`. Nothing was deployed or sent from the build environment (it has no keys and no RPC route).

## Why this exists
A rival entry (Signatory) verifies ML-DSA-65 signatures on chain with a formally verified third party contract. Parapet's post-quantum payee identity (PayeeKeys + SDK `pq.js`) was checked only off chain. The question: can a payee's identity statement also be proven on chain on Aevum today?

## Findings
1. **A verifier already exists on Aevum testnet.** Signatory deployed the upstream ML-DSA-65 verifier at `0x3066c6fff86d50FcEC743A6CD9f363e710919919` (their `deployments/aevum.json`, tx `0x13ae7d6b8189789889f29ab1ee52a85b13163639a7bef17ed8ba6cf59db8e20c`). It has no storage, owner or upgrade path, so anyone can call it. We reuse it instead of deploying 23 KB of third party bytecode ourselves. The owner must check the code on chain before use (command 1 below).
2. **Interface (EIP-8355 calling convention).** `staticcall(verifier, publicKey(1952) ‖ signature(3309) ‖ message)` returns one word: 1 if FIPS 204 `ML-DSA.Verify` accepts with an **empty context string**, else 0.
3. **Context mismatch, fixed.** Our off chain statements are signed with context `parapet-payee-v1`. Those do **not** verify on chain. New SDK function `signStatementOnChain` signs the same 32 byte digest with an empty context. Off chain verification is unchanged.
4. **Shanghai.** The verifier is the upstream `v3` build (23,422 bytes, SHA-256 of runtime `20b7b62d…ee291a`). Upstream's current v4 uses `MCOPY` and cannot run on Aevum. We ran all 57 upstream vectors (15 valid, 42 invalid) against the v3 bytes under `evm_version = "shanghai"`: 57 of 57 correct (`contracts/test/PqVerifierCompat.t.sol`).
5. **Caveat found by us.** A static scan of the v3 bytes finds two `MCOPY` opcodes (offsets 14563 and 14594), in code reached only behind a first-use flag. The 57 vectors do not execute them. If a path did reach one on Shanghai, the call would hit an invalid opcode and fail. `PayeeKeyAttestor` treats any failed or non-1 answer as rejection, so the failure is closed (a valid signature might be refused; an invalid one can never be accepted by this). Signatory reports live use on Aevum without this occurring. We did not test on the live chain.

## What we built
`contracts/src/PayeeKeyAttestor.sol` (separate contract, no change to PayeeKeys, so no redeploy of it):
- `attest(nameHash, notBefore, notAfter, publicKey, signature)`, callable by anyone (the signature is the authority).
- Reverts unless: the registry has a payee for the name; PayeeKeys has an **active** key hash for it; `keccak256(publicKey)` equals that hash; the window is current; the verifier answers 1 for the digest `keccak256("parapet-payee-statement-v1", chainid, registry, nameHash, payee, notBefore, notAfter)` (identical to the SDK `statementDigest`).
- Stores key hash, payee, window, block and time; emits `PayeeKeyAttested`. `attestationOf(nameHash)` returns the record plus `current`, which is false after a name transfer, a key change or the window ending.
- Fails closed on a reverting verifier, an answer other than 1, or no code at the verifier address.
- Not on the payment path: the vault never reads it.

Tests: `contracts/test/PayeeKeyAttestor.t.sol`, 21 tests, using the **real verifier bytecode and a real SDK signature** (`sdk/scripts/gen-onchain-pq-fixture.mjs`, public test seed) plus stand-in verifiers for the failure paths. Whole suite: 318 passed, 0 failed (`forge test`), SDK 109 passed.

## Gas
| Figure | Value | Source |
|---|---|---|
| `attest()` with the real verifier, 32 byte message | **4,284,024** | **Measured here** (Foundry, shanghai, includes storage writes; excludes the 21,000 base and calldata) |
| Calldata, 5,508 bytes, mostly non-zero | about 88,000 | Estimate: 16 gas per non-zero byte |
| So one `attest` transaction | about **4.4M** | Estimate from the two rows above |
| Verifier alone, worst of the 57 upstream vectors | 4,834,628 | **Measured here** (long messages, not our case) |
| Verifier alone, empty message | 3,509,486 (v4) / 3,701,979 (v3) | **Quoted** from eth-act/ml-dsa-fv docs; v3 is what runs here |
| Verifier, 32 byte message | 3,707,858 | **Quoted** from Signatory's `PROVENANCE.md` |
| Mined transactions that include one check | 3.87M to 3.97M | **Quoted** from Signatory |
| Largest mined transaction we know of on Aevum | 4,852,039 (their 96 line run approval) | **Quoted** from Signatory `drill.json` |
| ML-DSA-44 verify, for context | about 1.23M, plus about 4.1M once per key deploy | **Quoted** from the QDay article via the controller (Fireblocks); not our scheme |
| Cost at 1 gwei | about 0.0044 tQDAY | Arithmetic on the estimate |

**Block gas limit: unknown to us.** The evidence that about 4.4M fits is the 4.85M transaction Signatory mined. Set `--gas-limit 5000000` and treat a rejection for gas as the first thing to check. Precompiles (EIP-8355) are drafts and not on Aevum.

## Licence and trust
- Verifier: eth-act/ml-dsa-fv, **Apache-2.0** (licence copied at `contracts/test/fixtures/pq/LICENSE-ml-dsa-fv`). We copied the bytecode hex and the vectors into test fixtures only; the attestor does not embed it.
- **Third party code we did not write and did not audit.** Its formal proof (Lean) is stated against a newer EVM (Osaka semantics) than Aevum runs (Shanghai), and the v3 bytes were proved before the v4 round. Upstream says v3 and v4 are both verified; v3 is the one that fits Aevum.
- **The verifier's address is Signatory's deployment.** We rely on its code staying what it is (no storage, no upgrade path, checked by command 1). If we ever want independence we can deploy the same bytes ourselves.
- The chain still uses ECDSA. This does **not** make the chain, the vault, the registry or any owner key quantum safe. It proves one thing on chain: the key whose hash the payee committed signed a statement naming the payee's current address. It is not an audit and not production ready.

## Exact owner commands (one at a time, from the repo root, after `git pull`)
Prepare once: `export PATH=$HOME/.foundry/bin:$PATH` (skip if `cast` already works). Keystore account `parapet-deployer` asks for its password; nothing here prints a secret.

1. Check the live verifier is the pinned bytes. Expected output: `20b7b62dbeccab0b5255fb8202c37233611b10aeb7bb9dd4010d2f2817ee291a  -`
```
cast code 0x3066c6fff86d50FcEC743A6CD9f363e710919919 --rpc-url https://rpc-test.qday.info | sed 's/^0x//' | xxd -r -p | sha256sum
```
2. Deploy the attestor (registry, PayeeKeys v2, verifier). Copy the printed `Deployed to:` address.
```
forge create contracts/src/PayeeKeyAttestor.sol:PayeeKeyAttestor --rpc-url https://rpc-test.qday.info --account parapet-deployer --legacy --gas-price 1000000000 --broadcast --constructor-args 0xF756983908E96f4EcAb19DB22338290FaFCE83bF 0xEF1229470eb3E859733228cdC058Fc7BCDeDfE35 0x3066c6fff86d50FcEC743A6CD9f363e710919919
```
3. Make a fresh key and the attestation calldata for a demo name owned by your deployer address. This writes the secret key to `~/.parapet/` (mode 600) and prints the name hash and key hash.
```
cd sdk && npm ci && node scripts/make-attest-calldata.mjs "Parapet Attest Demo Ltd" 0x27f16231a3C39fe2Af1c360A2118c249499535A7 && cd ..
```
4. Register the name (use the printed name hash).
```
cast send 0xF756983908E96f4EcAb19DB22338290FaFCE83bF "register(bytes32,string)" <NAME_HASH> "Parapet Attest Demo Ltd" --rpc-url https://rpc-test.qday.info --account parapet-deployer --legacy --gas-price 1000000000
```
5. Commit the key hash (use the printed key hash).
```
cast send 0xEF1229470eb3E859733228cdC058Fc7BCDeDfE35 "commit(bytes32,bytes32)" <NAME_HASH> <KEY_HASH> --rpc-url https://rpc-test.qday.info --account parapet-deployer --legacy --gas-price 1000000000
```
6. Send the attestation (about 4.4M gas). Replace `<ATTESTOR>` with the address from step 2.
```
cast send <ATTESTOR> --data "$(cat ~/.parapet/pq-attest-calldata.hex)" --gas-limit 5000000 --rpc-url https://rpc-test.qday.info --account parapet-deployer --legacy --gas-price 1000000000
```
7. Read it back. The last line must be `true`.
```
cast call <ATTESTOR> "attestationOf(bytes32)((bytes32,address,uint64,uint64,uint64,uint64),bool)" <NAME_HASH> --rpc-url https://rpc-test.qday.info
```
Then send the controller: the attestor address, the step 6 transaction hash, and the step 7 output.

## Claim we may make, only after step 7 returns `true` and the transaction is mined successfully
> "For one demo payee on the Aevum testnet, an ML-DSA-65 signature over the payee's identity statement was verified on chain by a third party verifier contract, and the result is recorded in a Parapet contract. This is optional, costs about 4.4M gas once per payee, and is not part of the payment path. The chain itself still uses ECDSA."

Until then the honest sentence stays: "Payee identity statements are verified off chain; an on-chain check is built and tested but not yet run live."
