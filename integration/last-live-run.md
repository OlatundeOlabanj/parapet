# Live integration run

**Result: 12 PASS, 0 FAIL.** 

- Started (UTC): 2026-11-25T23:28:20.977Z   run id: `20261125232877y`
- Chain id 44005, RPC host `rpc-test.qday.info`
- Repo commit: `050b810450a2ac53c6ea9c4aef1a1723896913e8`   code check: RESULT: MATCH for both contracts
- Vault [0x2123A930...EFC3BE](https://explorer-test.qday.info/address/0x2123A93083f6c7bb351296d0aBa33A18caEFC3BE), registry [0xF7569839...CE83bF](https://explorer-test.qday.info/address/0xF756983908E96f4EcAb19DB22338290FaFCE83bF), token [0x45656983...233483](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483)
- Owner [0x27f16231...9535A7](https://explorer-test.qday.info/address/0x27f16231a3C39fe2Af1c360A2118c249499535A7), agent [0xe57b01D4...e182D9](https://explorer-test.qday.info/address/0xe57b01D440Fc55BE030695BE96E8F875Afe182D9), throwaway merchant [0xBC3DBD8E...bE2948](https://explorer-test.qday.info/address/0xBC3DBD8E667e881D7a5De7e29C8B0b85d6bE2948) (name "Acme Data 2877y Ltd")
- Engine: tx type legacy, finality mode auto, fallback 30 s, confirmations 2

## Money

- Planned: at most 0.182000 tUSD8 in requests (counting blocked ones), 0.070000 tUSD8 expected to leave the vault. Requests actually sent by the harness: 0.182000 tUSD8.
- Vault balance: 2.000000 tUSD8 before, 1.930000 tUSD8 after (0.070000 tUSD8 used).
- Owner wallet tUSD8: 8.000000 tUSD8 before, 8.070000 tUSD8 after (swept back from the merchant).
- Owner native (gas): 34.997098 before, 34.987871 after.

## Cases

| ID | Case | Result | Evidence |
|---|---|---|---|
| C00 | engine ABI and name hash match the deployed contracts | PASS | 41 vault and 10 registry ABI entries all present on chain; name hash agrees with the registry |
| C01 | normal payment: 402, pay, receipt, data | PASS | paid 10000, type 0 tx, finality final, merchant released the data |
| C02 | over budget, over cap | PASS | ExceedsDailyBudget and ExceedsPerPaymentCap blocked, events on chain, nothing moved |
| C03 | wrong payee: not allowed, and allowed but wrong address for the name | PASS | PayeeNotAllowed, then PayeeNameMismatch after the owner allowed the address; payee check says Mismatch |
| C04 | lookalike payee name is blocked and flagged | PASS | Cyrillic a: blocked + "close"; Limited: blocked + "close" |
| C05 | expired agent key is blocked | PASS | AgentExpired after the chain clock passed 1795649871 (real wait), nothing moved |
| C06 | revoked agent key is blocked | PASS | AgentRevoked after the owner revoked, setAgent on the same key still reverts |
| C07 | replay: engine, contract and merchant all refuse a second payment | PASS | engine sent no second tx, 409 on a changed body, contract said DuplicateKey, merchant said already_redeemed |
| C08 | approval over threshold: pending, owner approves, merchant releases | PASS | Pending, no tokens moved, merchant said receipt_not_executed, owner approved, paid once, merchant released data |
| C09 | lost response: exactly one payment | PASS | drop_after_broadcast: 1 tx, adopted=false; timeout_before_broadcast: 1 tx, adopted=false |
| C10 | restart mid payment: exactly one payment, same transaction | PASS | hang_after_broadcast: resumed, same tx 0xe6946dac, paid once; hang_before_broadcast: resumed, same tx 0x338a3238, paid once |
| C11 | log reads are paged at 1,000 blocks or less | PASS | 21 getLogs calls over 20638 blocks, widest 1000, 18 rows |

## Transactions

- **setup**: [0x7300bf69...ce7476](https://explorer-test.qday.info/tx/0x7300bf698fe6e8abadeabbba19c9b4b60255d0eb7dbc6cc4c074fac816ce7476), [0xde6ca663...4a8d67](https://explorer-test.qday.info/tx/0xde6ca66376117e34d7eb522becaead064ca657c9c7ac1daedefe3a55474a8d67)
- **C01**: [0xd7cf8f99...51bb4d](https://explorer-test.qday.info/tx/0xd7cf8f990c61add1a9c46ac9e56a447cfe6fc579608275d4c0077977c251bb4d), [0x58230481...c20eb9](https://explorer-test.qday.info/tx/0x58230481204edd7114bb3c854cc1adf6f1e772aa0f50c478e3f47b69fec20eb9), [0xc03ca334...d93b48](https://explorer-test.qday.info/tx/0xc03ca334fe200c6c91e59dde92197f70e334b0deaa2c8e422e8d6a9e1ed93b48), [0xa526bf31...3c3421](https://explorer-test.qday.info/tx/0xa526bf318f1ac401c978c603c21dfa0e1a5fb67a4b542aa89dfc09d5d33c3421)
- **C02**: [0x58bb6fed...ba7c99](https://explorer-test.qday.info/tx/0x58bb6fed7095d3950283a3415719d2f9f84801c19b4bac3a82fa025c19ba7c99), [0xee74f59d...505bd0](https://explorer-test.qday.info/tx/0xee74f59defa0c693f87af02c6980d3f98fe3e21d47bc8bb2ce21e5e682505bd0), [0xa2806837...f3d2a7](https://explorer-test.qday.info/tx/0xa280683792fc72d9f1b565ca235ad5690db02233d916d056055ecf09bcf3d2a7), [0xa378c72c...27157a](https://explorer-test.qday.info/tx/0xa378c72c19cfadcc4aefab20b2f8ab8306fac2c30bfa3823b399a9580e27157a), [0x5f861cf9...e53e71](https://explorer-test.qday.info/tx/0x5f861cf9008887ad40831ea3c122496a2f30df2c2762ca9d4bdd2c35c4e53e71), [0xd1eef7a1...1c1e0c](https://explorer-test.qday.info/tx/0xd1eef7a1bbf04fffe51ce35201687d257cafb07ade890a4fe63d2e6d621c1e0c)
- **C03**: [0xfd2f9fea...d784a5](https://explorer-test.qday.info/tx/0xfd2f9feafd06ced040d3edeb42716afdbfdd7e37d6321731c31f25ded4d784a5), [0xa11738bd...885235](https://explorer-test.qday.info/tx/0xa11738bdc9dab5062f4ddf915bdb6e70be1bd1776f698fa7b5b8ba0705885235), [0x3f8f3fad...1625fa](https://explorer-test.qday.info/tx/0x3f8f3fad2432c1c445cedd7f2f819fbf06568e452ef17e9dd011c5c8681625fa), [0x51255425...478be2](https://explorer-test.qday.info/tx/0x512554259b2e234b0aa5d56f672a636dd6b57734abe7968fd7650996c2478be2), [0x1ce6e410...80cfc9](https://explorer-test.qday.info/tx/0x1ce6e4109ecaa4ecab37a527d41f74b4bb72202ea0d437f3f2a75c7a4080cfc9)
- **C04**: [0x3ad66060...4de7f2](https://explorer-test.qday.info/tx/0x3ad66060ca8e77f97c2cd8ac53282be2aa93449c541ad69b7f7824a62d4de7f2), [0xee58cf85...db3925](https://explorer-test.qday.info/tx/0xee58cf858e6bcaeae7195167bb8493908af91653089cf7f623e8a737f8db3925), [0x3daee2d8...c8a0c0](https://explorer-test.qday.info/tx/0x3daee2d879ab4af6a0495821e14fde2652088b91aa7267fe4d91aec3f7c8a0c0), [0xe386d0ad...576bbc](https://explorer-test.qday.info/tx/0xe386d0ad51c664f2bb61f235fe094f597b038e032d3210db08344a8441576bbc)
- **C05**: [0x4863824a...2c183d](https://explorer-test.qday.info/tx/0x4863824a18ec51bfc4280f92cdaebfb3f3027073cc70f0b07a8a2141802c183d), [0xf59ad9a7...701ecc](https://explorer-test.qday.info/tx/0xf59ad9a79dae5b41e1c8d4ad30595374967d701c426278d815d30afef8701ecc), [0x08792710...fb378e](https://explorer-test.qday.info/tx/0x08792710fc5eb062a394a5486201cb8079808725df6327b3632fdd2bf6fb378e), [0x0be0f853...a59cee](https://explorer-test.qday.info/tx/0x0be0f8535b659ec536679e7d4ee3ec0240c03cb35ba0e6a2f20c808b5ea59cee)
- **C06**: [0xf3f6c26a...984e4c](https://explorer-test.qday.info/tx/0xf3f6c26abf70a025d81896384d030c56458dbef4e1e1c0e427f1165823984e4c), [0x589b13e2...024e95](https://explorer-test.qday.info/tx/0x589b13e2fe4d71a3b2505f7781435f5ad8e3befc64204fa9b42609efcf024e95), [0xeffcfd1b...5bca9b](https://explorer-test.qday.info/tx/0xeffcfd1b350d132ad421f9c22ab49520ae45ffe68f2686098848cedbac5bca9b), [0xd543fbad...1c273b](https://explorer-test.qday.info/tx/0xd543fbad43303c2eae1baef7d1d8531333875d71995f0d6b5309b29f181c273b), [0x9d1503b1...287b95](https://explorer-test.qday.info/tx/0x9d1503b15c2af0618965522bc686dca25e6ebb491ba88f1c54f3a3c235287b95), [0x92cb8203...ab27f1](https://explorer-test.qday.info/tx/0x92cb8203a067feed82a9ffa7a7bfa9ad7fe399e643acda19ff6e312229ab27f1)
- **C07**: [0xd4e595e8...76d758](https://explorer-test.qday.info/tx/0xd4e595e8c9de470762a81c1ca6096f8eef71b3d57b2f29ceef72ed435376d758), [0xd808398b...7190f8](https://explorer-test.qday.info/tx/0xd808398b7802958805c957dea0a7aba63c8306579a5d49e9adc2f472d67190f8), [0xae2a81c7...8dab8c](https://explorer-test.qday.info/tx/0xae2a81c7581ec5dda836a8a3118abd9b2761133fedc3b6add0b842203a8dab8c), [0xe8b2c849...aa41cc](https://explorer-test.qday.info/tx/0xe8b2c849401898acf5d9784f0b8dd6422cfbe9b168366aa5d64d1ec444aa41cc)
- **C08**: [0x5671e134...84e8ab](https://explorer-test.qday.info/tx/0x5671e1341dfa78255a58c74b1a8fb9b97208eed8329289e7e49d6b4d2c84e8ab), [0xcf19c8b8...27f337](https://explorer-test.qday.info/tx/0xcf19c8b8e1da19e9025ebc1f02e6e4af46bb1efa46754f68482adef73427f337), [0x49b73d73...5fc9e3](https://explorer-test.qday.info/tx/0x49b73d738ea581cd2f11618a370fa7f0783ca3ba33b5b86e011d79a8f35fc9e3), [0x57a61d86...318d66](https://explorer-test.qday.info/tx/0x57a61d861e0950ce5d76540c5a4cc945833c6e5ab5ccb4289e9ee6056b318d66)
- **C09**: [0xd6d6c86c...958f1f](https://explorer-test.qday.info/tx/0xd6d6c86c739628c96ea4166a5e84cc17c22deed1c2b1b8c45bd6792be6958f1f), [0xb522ad23...49aab7](https://explorer-test.qday.info/tx/0xb522ad23312f5139b4610cd3638dd310ac3df302069320504e8dfcb61149aab7), [0xe0176718...8dee2c](https://explorer-test.qday.info/tx/0xe0176718716a6318add40504d556eef271423ca8aead9a71c17e44cba18dee2c), [0xb60d10a4...6d45d2](https://explorer-test.qday.info/tx/0xb60d10a412535170080943f9735c389abf84582a8427d350a70bcf52806d45d2)
- **C10**: [0x553a2c7a...cd930d](https://explorer-test.qday.info/tx/0x553a2c7ab8d1bd4a825b09287e529861deadb55eb2c0d4dcb2c224a809cd930d), [0x5d8bb06a...b3a0dd](https://explorer-test.qday.info/tx/0x5d8bb06a01449d82ea6ce014c36252b18b9a30b7497277a74735b21bffb3a0dd), [0xe6946dac...133de0](https://explorer-test.qday.info/tx/0xe6946dac9a80a49373edec96f4951e326b22f0d2c6de0441483c62b639133de0), [0x732084a0...626757](https://explorer-test.qday.info/tx/0x732084a0ec97676a0dea52f620630a9fc9563459f9f45cc86f660dbe7f626757), [0x86dceffe...576ff6](https://explorer-test.qday.info/tx/0x86dceffed07e70f482dae9cac2ddb89fcb8411389d674dbf71b4c61857576ff6), [0x338a3238...9e1440](https://explorer-test.qday.info/tx/0x338a32388de001922450fde67503cfc7f95518f8d4ebbc2910512abc349e1440)
- **C11**: [0x8391c43a...5bc3da](https://explorer-test.qday.info/tx/0x8391c43a14a54ca051e47adf9c20492ee32c31311154665e91b14e626e5bc3da)
- **cleanup**: [0x1d95c5a5...0d9439](https://explorer-test.qday.info/tx/0x1d95c5a5af4481f1617a7be4f5d239e4402d51398672796ebf8029d4e30d9439), [0x648b1074...fc8a5c](https://explorer-test.qday.info/tx/0x648b10741825c1a4e658ac53073583ed172114f40291aeb30ad2a2d973fc8a5c), [0x952b81f8...fe1595](https://explorer-test.qday.info/tx/0x952b81f88a388332912d9cd2a8336490d8b0e01e568723366a3554aa88fe1595), [0x1206589f...8e27b4](https://explorer-test.qday.info/tx/0x1206589f57c3e8c0e4c6a9ef219554ccaacf8bea3765a30e5e9f4bf93d8e27b4), [0x8b7f5292...285d5e](https://explorer-test.qday.info/tx/0x8b7f5292245d4467a961a86368422c911e79c900742acdbd668b46dab7285d5e), [0x7190f1c6...766d22](https://explorer-test.qday.info/tx/0x7190f1c6046473570068614edf442f896fd774298d593b56a5d49b8b79766d22), [0xf2b9a2c2...1d461f](https://explorer-test.qday.info/tx/0xf2b9a2c24d2f3ba4add82d6aca68b8320c62742c378945c4e416253bc91d461f), [0xf5c20ac7...3d2aa0](https://explorer-test.qday.info/tx/0xf5c20ac7b9b5a29efb6860bed13ae2b6dfe6503bd2fb3f740d5eeb17193d2aa0), [0xe55e6ea2...2cf7dc](https://explorer-test.qday.info/tx/0xe55e6ea2c77b7de4ca64bd08e8b8220e29a623b9968cbd182e109e926b2cf7dc), [0xa713b71f...fd5006](https://explorer-test.qday.info/tx/0xa713b71f4d0a6f2c6a378725c5a58eaa0efa328e150604865ae9aa0f27fd5006)

## Cleanup

- merchant tokens swept back to the owner: 0.070000 tUSD8
- allowlist entries removed: 5
- agent 0xe57b01D440Fc55BE030695BE96E8F875Afe182D9 was new to the vault and keeps the test rules (daily 0.800000 tUSD8); revoke it or change the rules if that is not wanted
- leftover gas money in the throwaway wallets swept back to the owner (best effort)

No private key, password or keystore content is printed or written by this tool. Test network and fake data only.

Made by TJS Code
