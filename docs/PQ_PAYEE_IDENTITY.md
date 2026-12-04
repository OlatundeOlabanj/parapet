# Post-quantum payee identity (T1.17, T2.26)

Update 4 Dec 2026: `PayeeKeys` is deployed on chain 44005 and source verified, and Slither has since been run (`contracts/SLITHER.md`). It has not been independently reviewed. The line below is the earlier status.

Status 27 Nov 2026: contract `PayeeKeys` (23 tests), SDK `parapet-sdk/pq` (12 tests), engine statement store and `pq` field (10 tests) are built and tested on a mock chain. NOT deployed. NOT independently reviewed. Slither NOT run.

## The problem it answers
Confirmation of Payee checks that a name and an address belong together. The weak point is the payee's ordinary wallet key (secp256k1). If it is stolen, or one day broken by a quantum computer, the holder can move the registry name to a new address and the check passes for the thief. The vault would still only pay addresses the owner allowed, but a payer who adds a new allowed address trusts the registry answer.

## What it does
1. The payee makes an ML-DSA-65 key pair (FIPS 204, 1,952 byte public key, 3,309 byte signature) with `engine/scripts/pq-attest.mjs keygen`.
2. The payee commits `keccak256(publicKey)` for their registered name in the `PayeeKeys` contract (32 bytes on chain).
3. The payee signs a statement: "name N pays to address A on chain 44005, registry R, from time X until time Y".
4. The payer's engine receives the statement (`POST /api/payee/statement`), verifies the ML-DSA signature off chain and compares the key hash with the one on chain.
5. `GET /api/payee/check` then returns a `pq` field: `attested`, `warning` (key committed but no valid statement for this address, or a key change is pending), `none` (no key committed) or `unknown` (chain unreadable). The verdict is never changed. Only the vault blocks payments.

## Why a thief cannot just replace it
- A thief with the wallet key can move the name and can commit a key, but cannot sign for the old key. A payer sees `warning`, because no statement for the new address verifies against the committed key.
- A change of an existing key only takes effect after `CHANGE_DELAY` (48 h in production, short on testnet and labelled so). The pending change is public (`keyOf`, `KeyChangeProposed`) and the check reports it.
- The owner can `lock` the key. After that nobody can change it, including the owner. Locked means a lost PQ key cannot be replaced either. That trade is the owner's choice.

## Honest scope (use these words)
- The chain does not verify ML-DSA. QDay has no verifier or precompile today and plans native ML-DSA-65 accounts in Q2 2027. The signature is checked by the payer's engine. A payer who does not run it gets no protection from this.
- It protects payees that opted in. A payee with no committed key is not protected. A thief who reaches a name before its owner commits a key can commit his own.
- It does not make the chain, the vault, the payer's keys or the token post-quantum. The vault never reads `PayeeKeys` and no vault rule changed.
- Statements expire. A payee must re-sign. A leaked PQ secret key lets the holder sign statements until the key is changed (after the delay) or the name is moved.

## Run it (payee side)
```
node engine/scripts/pq-attest.mjs keygen --out pq-key.json
node engine/scripts/pq-attest.mjs commit-cmd --key pq-key.json --name "Acme Data Ltd" --payee-keys <PayeeKeys address>
node engine/scripts/pq-attest.mjs statement --key pq-key.json --name "Acme Data Ltd" --payee <address> --registry <registry> --out statement.json
node engine/scripts/pq-attest.mjs submit --file statement.json --engine http://127.0.0.1:8787
```
Engine side: set `PAYEE_KEYS_ADDRESS` (or `PayeeKeys` in `config/addresses.json`). Unset means the feature is off and nothing changes.

## Deploy
`REGISTRY_ADDRESS=0xF756983908E96f4EcAb19DB22338290FaFCE83bF CHANGE_DELAY=120 forge script contracts/script/DeployPayeeKeys.s.sol --rpc-url https://rpc-test.qday.info --legacy --with-gas-price 1gwei --broadcast --account <keystore>`
It reuses the live registry. The vault is untouched. Then verify source on the explorer and add the address to `config/addresses.json`.

## To do before it is claimed anywhere public
Independent review of `PayeeKeys.sol`, Slither, deploy and verify, one real commit and one real attested check on chain 44005 with transaction links, web display of the `pq` field, and a line in the demo video.
