# Live integration run

**Result: 12 PASS, 0 FAIL.** 

- Started (UTC): 2026-11-28T23:13:59.911Z   run id: `2026112823138vi`
- Chain id 44005, RPC host `rpc-test.qday.info`
- Repo commit: `fbc3af464879fc6e3e200376e866359a26c09c45`   code check: RESULT: MATCH for both contracts
- Vault [0xa7e10A06...BfC288](https://explorer-test.qday.info/address/0xa7e10A06D1a333BA7437712833595Fb4aeBfC288), registry [0xF7569839...CE83bF](https://explorer-test.qday.info/address/0xF756983908E96f4EcAb19DB22338290FaFCE83bF), token [0x45656983...233483](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483)
- Owner [0x27f16231...9535A7](https://explorer-test.qday.info/address/0x27f16231a3C39fe2Af1c360A2118c249499535A7), agent [0xe57b01D4...e182D9](https://explorer-test.qday.info/address/0xe57b01D440Fc55BE030695BE96E8F875Afe182D9), throwaway merchant [0x20CB809B...438b01](https://explorer-test.qday.info/address/0x20CB809B09a3f8C1c6B5B78FdF01De026B438b01) (name "Acme Data 138vi Ltd")
- Engine: tx type legacy, finality mode auto, fallback 30 s, confirmations 2

## Money

- Planned: at most 0.182000 tUSD8 in requests (counting blocked ones), 0.070000 tUSD8 expected to leave the vault. Requests actually sent by the harness: 0.182000 tUSD8.
- Vault balance: 0.500000 tUSD8 before, 0.430000 tUSD8 after (0.070000 tUSD8 used).
- Owner wallet tUSD8: 10.570000 tUSD8 before, 10.640000 tUSD8 after (swept back from the merchant).
- Owner native (gas): 49.984490 before, 49.979593 after.

## Cases

| ID | Case | Result | Evidence |
|---|---|---|---|
| C00 | engine ABI and name hash match the deployed contracts | PASS | 57 vault and 10 registry ABI entries all present on chain; name hash agrees with the registry |
| C01 | normal payment: 402, pay, receipt, data | PASS | paid 10000, type 0 tx, finality final, merchant released the data |
| C02 | over budget, over cap | PASS | ExceedsDailyBudget and ExceedsPerPaymentCap blocked, events on chain, nothing moved |
| C03 | wrong payee: not allowed, and allowed but wrong address for the name | PASS | PayeeNotAllowed, then PayeeNameMismatch after the owner allowed the address; payee check says Mismatch |
| C04 | lookalike payee name is blocked and flagged | PASS | Cyrillic a: blocked + "close"; Limited: blocked + "close" |
| C05 | expired agent key is blocked | PASS | AgentExpired after the chain clock passed 1795908393 (real wait), nothing moved |
| C06 | revoked agent key is blocked | PASS | AgentRevoked after the owner revoked, setAgent on the same key still reverts |
| C07 | replay: engine, contract and merchant all refuse a second payment | PASS | engine sent no second tx, 409 on a changed body, contract said DuplicateKey, merchant said already_redeemed |
| C08 | approval over threshold: pending, owner approves, merchant releases | PASS | Pending, no tokens moved, merchant said receipt_not_executed, owner approved, paid once, merchant released data |
| C09 | lost response: exactly one payment | PASS | drop_after_broadcast: 1 tx, adopted=false; timeout_before_broadcast: 1 tx, adopted=false |
| C10 | restart mid payment: exactly one payment, same transaction | PASS | hang_after_broadcast: resumed, same tx 0x0717682f, paid once; hang_before_broadcast: resumed, same tx 0xcde05374, paid once |
| C11 | log reads are paged at 1,000 blocks or less | PASS | 15 getLogs calls over 14455 blocks, widest 1000, 18 rows |

## Transactions

- **setup**: [0xe747af3c...adc158](https://explorer-test.qday.info/tx/0xe747af3c0f658e05387057989467232100f8fee1545997f2bef8c35892adc158), [0x625207d3...51a0e2](https://explorer-test.qday.info/tx/0x625207d3fb7754a70017c13f0775bff0ddf7917acd970b88dd2332126e51a0e2)
- **C01**: [0x6daf264a...bff1ca](https://explorer-test.qday.info/tx/0x6daf264a2bc80bab6325e023a156668d145cbcb815856cb97b2c893fe6bff1ca), [0xde78cfc2...0bf372](https://explorer-test.qday.info/tx/0xde78cfc2471f90627b222be8c21061de9dda957f7add0502ec6430f9070bf372), [0x7d1c798d...013a0d](https://explorer-test.qday.info/tx/0x7d1c798d9966287254a432cd754c9cab463a70609293f77851d606755b013a0d), [0x89ea3a84...3a304c](https://explorer-test.qday.info/tx/0x89ea3a84a4eca1fd8c8570b8bf2deef7060453cc9db8a934f9f0402d6e3a304c)
- **C02**: [0x0900387e...cceea8](https://explorer-test.qday.info/tx/0x0900387e23481aeefcb26373f771e21d1b8547004e45ed5d1a135bad88cceea8), [0xb2585af2...0f6768](https://explorer-test.qday.info/tx/0xb2585af297047f54465ec23c88b4dbd22ae2ec6aae7db016ef512297ce0f6768), [0x523f9a28...40fc81](https://explorer-test.qday.info/tx/0x523f9a28c47e1f3b35c5ef2ff6d0902be88a4549d1d1d63e92af95a04640fc81), [0x58567581...cdf975](https://explorer-test.qday.info/tx/0x58567581861af88d4d1f022eda73b39fd43777bfb730813d354bd61c98cdf975), [0x8dabd2ed...de7ec3](https://explorer-test.qday.info/tx/0x8dabd2edc8304a693c1f3829bda788fe793c335e3e9a3de9988abdd389de7ec3), [0x3f9acb7d...7a5bae](https://explorer-test.qday.info/tx/0x3f9acb7dab1c38b83410bcc55a99999c63815c181fe155707bc164c9a47a5bae)
- **C03**: [0x5c028523...6de411](https://explorer-test.qday.info/tx/0x5c028523b26596b3ae8f05a39f2c143e630fab5f1d2b9f3a1b3f8ef8876de411), [0xa67a6901...435efe](https://explorer-test.qday.info/tx/0xa67a69016782f7220c5309d771204070e13c911c29a39710f57011ead5435efe), [0x474bb0b4...6919fa](https://explorer-test.qday.info/tx/0x474bb0b44d2202478ce845af1a9b4d941959d9b631cab63dccabe1e6ec6919fa), [0x4441c727...5e98b8](https://explorer-test.qday.info/tx/0x4441c727f77562332dc21bba22318f62ab60f6b371e42a2b17e3047b855e98b8), [0x10b49898...0e9c75](https://explorer-test.qday.info/tx/0x10b49898d33b115ca7144af4125a20fc5c3c6a4f4647bb96d7311fdcbb0e9c75)
- **C04**: [0xd4b067f3...8cb132](https://explorer-test.qday.info/tx/0xd4b067f3c692345519bc1bf81f632d72b6aac3557def240a73173e40818cb132), [0x09eab11c...1c19f5](https://explorer-test.qday.info/tx/0x09eab11ceb38cc01dee57f8209cb843b751ad943682fba5ec9c25c43971c19f5), [0x2ad71372...9b679f](https://explorer-test.qday.info/tx/0x2ad713729d6cc96badc895b11b933cb74502edde5dd07ea038bb6ee04e9b679f), [0xa7d7a1a5...c70f4e](https://explorer-test.qday.info/tx/0xa7d7a1a5bd3f04b58d9db3f1ebbe8c8f04e210e1027f3ab9479dcfa723c70f4e)
- **C05**: [0x0d45ab79...062ca7](https://explorer-test.qday.info/tx/0x0d45ab7910203045aac1ff682a0a65af0e495102c3bb55a42ac38047ef062ca7), [0x5e354b10...428526](https://explorer-test.qday.info/tx/0x5e354b10bd49f103910916a3dbbbf506c696d8fed9efb95d699d04b152428526), [0x6437d45e...9ba018](https://explorer-test.qday.info/tx/0x6437d45e2f9ea238ed0580c79b8892762e4f5ad025d13aace80b1fe7049ba018), [0x557d18cd...7d19a7](https://explorer-test.qday.info/tx/0x557d18cdd32b33268c2bbae0846b2feff08173134aae6aeaf7164ee5ea7d19a7)
- **C06**: [0x158df171...a73ea9](https://explorer-test.qday.info/tx/0x158df171c8b21cc5bad4f811dca7e7456f8d386755e52548a09059fb5da73ea9), [0xc65669ec...bc2d49](https://explorer-test.qday.info/tx/0xc65669ecb837d72dbf68485ef4be97fbd5163453ed16f31efb13e15c97bc2d49), [0x8446492f...301c66](https://explorer-test.qday.info/tx/0x8446492f3d8c0c6e27797ae23ed998d01fe5343d0dc7f1378dee3fd7f7301c66), [0x4e89b4c6...ccbc0d](https://explorer-test.qday.info/tx/0x4e89b4c6798bc16b9ba3a132edb7538bdd6899a4c4923f3aed1ae312cfccbc0d), [0x19c683fa...e0733f](https://explorer-test.qday.info/tx/0x19c683facc2168023e75af15198ed6c8bd79992dd8e7886372bbd2ea31e0733f), [0xaed22c53...69e8d1](https://explorer-test.qday.info/tx/0xaed22c53945bc1d130f0fb86b08072c3b13ea49432f7319f5833bd237769e8d1)
- **C07**: [0x4c4850b6...095a7f](https://explorer-test.qday.info/tx/0x4c4850b654022260fa1ff4c026767163ad31e96509e3ba527bb3e18c21095a7f), [0x200ccc45...f7344e](https://explorer-test.qday.info/tx/0x200ccc456c60c2655d521839f36afc46bbad4d983c6838e49ea4862838f7344e), [0xa118936b...6e2bdc](https://explorer-test.qday.info/tx/0xa118936b5d9b01ae7909ddcdba8b9a50e6047602b0549f8fbc93fe81f16e2bdc), [0x3e4bf953...d31b13](https://explorer-test.qday.info/tx/0x3e4bf9538eccb65f41ca31af67a926a99872c75d5e501450b0561be4b1d31b13)
- **C08**: [0x5b7f9c1b...8a4210](https://explorer-test.qday.info/tx/0x5b7f9c1b7b95848089848b8c13075562a948c76a5d50b0f2c6cd06df808a4210), [0x11e3dfae...46d97c](https://explorer-test.qday.info/tx/0x11e3dfae2f00521555b6057adb071b19e9cd90ed85de0a27048e69ba7e46d97c), [0x23a3f671...e76092](https://explorer-test.qday.info/tx/0x23a3f6718cc9c3a98c6ff543d924a655a72543c7f9c72acb675070cdc4e76092), [0xdf0ac73d...0ef0c7](https://explorer-test.qday.info/tx/0xdf0ac73da423b031195e338cdeb9d90b9e064b9b5321f86785524c31690ef0c7)
- **C09**: [0x23ef1c1e...ae237b](https://explorer-test.qday.info/tx/0x23ef1c1e5047ab7a29d044f53eb1000e8ed062abc862009cc9c873b248ae237b), [0xca62a6c4...8ef272](https://explorer-test.qday.info/tx/0xca62a6c4e6117f1e496edbbdd6d667979a2187f8518015fb3e2e9ba4ba8ef272), [0x758dbbfd...2ebf9b](https://explorer-test.qday.info/tx/0x758dbbfd5973866f3e423bb97604a2ae6b2cabdf048f86da05a3d979ea2ebf9b), [0x73becb13...d1f2ec](https://explorer-test.qday.info/tx/0x73becb13c6ca07b8891148bf699511ee09e9b6c969b7a5885f7a5a994fd1f2ec)
- **C10**: [0x185fdea9...ff2408](https://explorer-test.qday.info/tx/0x185fdea9a3b72809752fed923838109e891c5611e15487311d4bc234b1ff2408), [0x3534d886...cb2d19](https://explorer-test.qday.info/tx/0x3534d886bc24f4c61c4d4445731c5c66bd70747a447e1d592e6cecb4f5cb2d19), [0x0717682f...4ecf1e](https://explorer-test.qday.info/tx/0x0717682f25ec24b57d6154968eda3a2d5421e7317bcb3a5e4737231abc4ecf1e), [0xc5cf8fa5...e0820e](https://explorer-test.qday.info/tx/0xc5cf8fa5e92f1f4805af140e09e27a69c6fbe323109c50ec6eb1bb637ee0820e), [0xd8121c4b...e99e64](https://explorer-test.qday.info/tx/0xd8121c4b9eed409c40982c49dee0d172790420bc09101251177369467ce99e64), [0xcde05374...a701c1](https://explorer-test.qday.info/tx/0xcde053741f92c595efeff30e6e007f48e9a74009d822bf76a0f5f4ee71a701c1)
- **C11**: [0xd3224c9c...8ab46c](https://explorer-test.qday.info/tx/0xd3224c9cd8df9a3d26be93b471e6e6fb8dd348b065365064e5b5a12cb88ab46c)
- **cleanup**: [0x6da65ac9...bc852e](https://explorer-test.qday.info/tx/0x6da65ac9b0edef89a32ad4be1782cc38c837eb8b6bf3a42a5fdc426f0fbc852e), [0xf714e523...fd9200](https://explorer-test.qday.info/tx/0xf714e523f313721718c3b52051d29b233c02fc09ed494d2a37680342cffd9200), [0x18adc45b...9dc6d8](https://explorer-test.qday.info/tx/0x18adc45b70436dd129bf4ce2db41934b1ef81e012271fc4b7f59f38ca09dc6d8), [0x8dd507bc...8e1e3d](https://explorer-test.qday.info/tx/0x8dd507bc28653876a1f1645065fea51f266160d0e63c284a9e6003706c8e1e3d), [0x2b7696d3...61d882](https://explorer-test.qday.info/tx/0x2b7696d3525bcfa6da2fb461c0bb102831c9f2712572288527e13155b561d882), [0x319b2a34...c29a23](https://explorer-test.qday.info/tx/0x319b2a34190fc1235e1523514ef71444c8ce9fcd044b5d5dcd6634c340c29a23), [0x34526636...246645](https://explorer-test.qday.info/tx/0x34526636ac15eaa8b771264bbb0a47e379b6b68946d39e4b430514f652246645), [0x9d6260b6...0f7f5c](https://explorer-test.qday.info/tx/0x9d6260b605bc7c6f1be9c6018a15ea8b5b155df31a72e0b38abdfd972c0f7f5c), [0x1a8411a9...a8c8fc](https://explorer-test.qday.info/tx/0x1a8411a91270c6eba76a534e9682945cfef2f25f242ec187733f0c7231a8c8fc), [0x605e939b...0c722b](https://explorer-test.qday.info/tx/0x605e939b6945e03cbe289353132cacb2f1fc3f024a5491600e5573d53b0c722b)

## Cleanup

- merchant tokens swept back to the owner: 0.070000 tUSD8
- allowlist entries removed: 5
- agent 0xe57b01D440Fc55BE030695BE96E8F875Afe182D9 was new to the vault and keeps the test rules (daily 0.800000 tUSD8); revoke it or change the rules if that is not wanted
- leftover gas money in the throwaway wallets swept back to the owner (best effort)

No private key, password or keystore content is printed or written by this tool. Test network and fake data only.

Made by TJS Code
