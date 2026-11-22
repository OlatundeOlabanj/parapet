# Feedback for QDay (what we measured while building on Aevum testnet)

Facts only. Each item says how we checked it. "Pending" means we have not measured it yet. Offered to the QDay team as developer feedback.

| # | Finding | How we checked | Date |
| --- | --- | --- | --- |
| 1 | ERC-8004 Identity Registry has no code at the canonical testnet address 0x8004A818BFB912233c491871b3d84c89A494BD9e or the mainnet address 0x8004A169FB4a3325136EB29fA0ceB6D2e539a432 on chain 44005 | `eth_getCode` against https://rpc-test.qday.info returned `0x` for both | 18 Nov 2026 |
| 2 | The web faucet refuses addresses with no mainnet ETH, USDT or USDC. The Discord `/faucet` command has no such rule and sent 1 tQDAY and 5 tUSD8. The starter kit does not mention this difference, and several participants asked about it on the Q&A tab | Owner used both; bot reply and organiser statement | 18 Nov 2026 |
| 3 | tUSD8 supply for testing is small: 5 once via Discord per account, plus 1 per 24 hours per address on the web faucet (needs a mainnet balance). This limits how many live payments a demo can make | Organiser statement, QDay docs, and the owner's own claim verified on chain with `balanceOf` returning 1000000 | 19 Nov 2026 |
| 4 | tUSD8 at 0x456569838f1d43009A91ebA4263147Afd7233483 is an upgradeable proxy with unverified source on the explorer | Explorer page | 18 Nov 2026 |
| 5 | Official docs say Shanghai EVM and that Cancun bytecode reverts with `invalid opcode`. The starter kit page and the Discord help text were not mentioned in the DoraHacks starter kit PDF we first used | Read the QDay docs 19 Nov; our own deploy test pending | 19 Nov 2026 |
| 6 | Explorer verification is documented by QDay as not working yet, which conflicts with the DoraHacks submission wording "verified source code". We publish a bytecode match proof instead | QDay starter kit docs; our own `forge verify-contract` attempt pending | 19 Nov 2026 |
| 7 | Real gas price and gas used per action (pay, approve, revoke) | Pending: first deploy | |
| 8 | Are ERC-4337 EntryPoint, bundler, paymaster or x402 facilitator live? | Not tested. The site lists them as coming soon. Parapet does not use them | |

## Finding: explorer verification works (22 Nov 2026)
Measured by the owner on chain 44005: `forge verify-contract ... --verifier blockscout --verifier-url https://explorer-test.qday.info/api/ --compiler-version 0.8.26 --watch` gave `Pass - Verified` for a Shanghai build compiled with Foundry 1.9.0. This contradicts the starter kit note that explorer verification is not working. Another builder reported the same in the hackathon chat. Suggest updating the kit.

## Finding: the `finalized` tag works and trails latest by about 95 minutes (22 Nov 2026)
Measured by the owner with a read only probe (270 s window, 10 readings): chain 44005, client cdk-erigon validium, block time 1.05 s. Both `finalized` and `safe` exist and move, and both sit about 5,447 blocks (about 5,719 s) behind `latest`. Consequence for payment code: show "seen", "confirmed (N blocks)" and "finalized" as separate states, and do not wait for `finalized` for small payments. Also: tUSD8 shows no value in the EIP-1967 implementation slot (runtime code is 1,496 bytes), so we no longer say it is an EIP-1967 proxy. Base fee is about 7e-9 gwei and the priority fee about 1.2 gwei.
