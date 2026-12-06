# Live integration run

**Result: 3 PASS, 0 FAIL.** 

- Started (UTC): 2026-12-06T08:57:11.960Z   run id: `202612060857tgl`
- Chain id 44005, RPC host `rpc-test.qday.info`
- Repo commit: `fd4a661cbb13261edd033bda1204a15b40e0dd40`   code check: RESULT: MATCH for both contracts
- Vault [0xa7e10A06...BfC288](https://explorer-test.qday.info/address/0xa7e10A06D1a333BA7437712833595Fb4aeBfC288), registry [0xF7569839...CE83bF](https://explorer-test.qday.info/address/0xF756983908E96f4EcAb19DB22338290FaFCE83bF), token [0x45656983...233483](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483)
- Owner [0x27f16231...9535A7](https://explorer-test.qday.info/address/0x27f16231a3C39fe2Af1c360A2118c249499535A7), agent [0xe57b01D4...e182D9](https://explorer-test.qday.info/address/0xe57b01D440Fc55BE030695BE96E8F875Afe182D9), throwaway merchant [0xeF0ecBa7...BD2625](https://explorer-test.qday.info/address/0xeF0ecBa7fDc7Fed2F2FDd45939248338aFBD2625) (name "Acme Data 57tgl Ltd")
- Engine: tx type legacy, finality mode auto, fallback 30 s, confirmations 2

## Money

- Planned: at most 0.182000 tUSD8 in requests (counting blocked ones), 0.070000 tUSD8 expected to leave the vault. Requests actually sent by the harness: 0.040000 tUSD8.
- Vault balance: 0.332500 tUSD8 before, 0.312500 tUSD8 after (0.020000 tUSD8 used).
- Owner wallet tUSD8: 13.730000 tUSD8 before, 13.750000 tUSD8 after (swept back from the merchant).
- Owner native (gas): 54.914435 before, 54.913053 after.

## Cases

| ID | Case | Result | Evidence |
|---|---|---|---|
| C01 | normal payment: 402, pay, receipt, data | PASS | paid 10000, type 0 tx, finality final, merchant released the data |
| C03 | wrong payee: not allowed, and allowed but wrong address for the name | PASS | PayeeNotAllowed, then PayeeNameMismatch after the owner allowed the address; payee check says Mismatch |
| C08 | approval over threshold: pending, owner approves, merchant releases | PASS | Pending, no tokens moved, merchant said receipt_not_executed, owner approved, paid once, merchant released data |

## Transactions

- **setup**: [0x49a0131d...7647e3](https://explorer-test.qday.info/tx/0x49a0131ddea966567de84e519b6c6da0a483b1c1c3a486bdcfb20419bc7647e3), [0x26d9581f...954089](https://explorer-test.qday.info/tx/0x26d9581fc13e7dc0f1dee170d972860a6209cf76d682e53b32238c1c97954089)
- **C01**: [0xc1302254...754cce](https://explorer-test.qday.info/tx/0xc1302254dd62f3209ae427a7a6a01fe340882757e5c2d6e74b14d3a9d4754cce), [0xb8695696...1c2836](https://explorer-test.qday.info/tx/0xb8695696bcbeb9a7834e97eb6dbbc29f785986c938bdcfae56ee7da8a91c2836), [0xdbbc669f...f4f2eb](https://explorer-test.qday.info/tx/0xdbbc669f661e6ba59d4519e4e06a64dc43fc31a6d6e1995400e34a278ef4f2eb), [0xde6adeb5...cfd78a](https://explorer-test.qday.info/tx/0xde6adeb5af0c8cf4bdb5e5d08c98f198810d831aa2d72214cd4e36b596cfd78a)
- **C03**: [0xa33e4492...b196a0](https://explorer-test.qday.info/tx/0xa33e4492ba793ea6cf68d320dd6bb41f680f855afb17914ee11e8dad7ab196a0), [0x63f8b73a...07739b](https://explorer-test.qday.info/tx/0x63f8b73affbcb53e58677cb108e109b29edd8f3938152c0d15c742057507739b), [0x66d02c65...0b24dd](https://explorer-test.qday.info/tx/0x66d02c657279237643a6ed4a9b9d3cff5c1225a8d47f00d02f8388d5170b24dd), [0x3f804ad9...cd087e](https://explorer-test.qday.info/tx/0x3f804ad95bc464ad8a6d1349c0e68f751a425c41a74bb41299344f5ae6cd087e), [0x9467da02...3f0725](https://explorer-test.qday.info/tx/0x9467da028b4865ed6a3095515bf7b21b8c7655aa9edb93c65ea2829c743f0725)
- **C08**: [0x6241e8ef...1c4bca](https://explorer-test.qday.info/tx/0x6241e8ef2d2d3717101ed7356820f32fd7803ec2531efe5992d7bf2e691c4bca), [0x652ebab2...8f1edf](https://explorer-test.qday.info/tx/0x652ebab250c2b4bbc637a057ba2264f0df45ae4f9bba459c4fd9c021318f1edf), [0xe8aed8f3...acbf25](https://explorer-test.qday.info/tx/0xe8aed8f38a406de80b7fd77b8a52d0ceb9904e2a106963ee54b11dffe7acbf25), [0x198d46f2...4ffdcf](https://explorer-test.qday.info/tx/0x198d46f2d6587d1b8504976c97a71bf9df9195f91ad2cdf9d424c1a2da4ffdcf)
- **cleanup**: [0x44a5f84a...1b5426](https://explorer-test.qday.info/tx/0x44a5f84a3ed3f2bd60157ad9435b80bf7cee7bbdba2f9fa93c7668eb8c1b5426), [0x05e1df10...f39428](https://explorer-test.qday.info/tx/0x05e1df105a24e5f8ee076a026fc0d6ab7d29fe95d2c77a9eabc2f569d1f39428), [0xd41c7114...97a701](https://explorer-test.qday.info/tx/0xd41c7114a9d3dafe60a124e7c8a52cfe464ab501838c9e9b344f14620697a701), [0xe748bf82...8de23f](https://explorer-test.qday.info/tx/0xe748bf8236ebf4e6323a2c8d22f9ae2f680edb946b5a561e4c42c6eccb8de23f), [0xe188a692...6c6a48](https://explorer-test.qday.info/tx/0xe188a692dbef5a125660097c20e541f1efa16a4e7ec7834b25c6c61abe6c6a48)

## Cleanup

- merchant tokens swept back to the owner: 0.020000 tUSD8
- allowlist entries removed: 2
- agent 0xe57b01D440Fc55BE030695BE96E8F875Afe182D9 rules restored
- leftover gas money in the throwaway wallets swept back to the owner (best effort)

No private key, password or keystore content is printed or written by this tool. Test network and fake data only.

Made by TJS Code
