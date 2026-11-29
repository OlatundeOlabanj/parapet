# Live hash lock test (2026-11-29T00:03:11.354Z)

Chain 44005. Vault 0xa7e10A06D1a333BA7437712833595Fb4aeBfC288. Owner 0x27f16231a3C39fe2Af1c360A2118c249499535A7. Lock anchor [redacted] (the codes are not recorded).

The ATTACK rows are transactions sent by the owner key WITHOUT the right code. They are mined and show Reverted on the explorer: that is the proof.

| Step | Expected | Node said | Mined | Result | Transaction |
|---|---|---|---|---|---|
| 1. owner sets the lock (6 codes, threshold 1) | ok | no error | Success | PASS | [0x354b3a3b](https://explorer-test.qday.info/tx/0x354b3a3b25eb4e65576a4769ec6aadbc08f0afcc5921154e7e10d7c3f2ac9a76) |
| 1b. lock is on: head is the proof, 4 usable codes | head=c[5], remaining=4 | remaining=4 | read | PASS | - |
| 2. ATTACK: withdraw 0.000001 with no code | HashLockRequired | HashLockRequired | Reverted | PASS | [0x42de9721](https://explorer-test.qday.info/tx/0x42de972101dae8ff2bed04a21629edb2999b62697ed77ab1678e3abdd1cddf11) |
| 3. ATTACK: add an agent with no code | HashLockRequired | HashLockRequired | Reverted | PASS | [0x8bfe6cc9](https://explorer-test.qday.info/tx/0x8bfe6cc9a9304fa7b73cb0ea06c236cc655777d1b11dea805db3ef81524c9479) |
| 4. ATTACK: withdraw with a made-up code | BadHashCode | BadHashCode | Reverted | PASS | [0xa4ddd6a5](https://explorer-test.qday.info/tx/0xa4ddd6a5c8b4f5dddbbcd074e3729f1299ae7ca26b7fe1caefbfa9336ad3db98) |
| 5. ATTACK: withdraw with the public proof c[5] | BadHashCode | BadHashCode | Reverted | PASS | [0x6f196f8f](https://explorer-test.qday.info/tx/0x6f196f8f45ecd014d9f350d59c034d8ef9fe1c6cf785b2f479bc9da3af8b5f5b) |
| 6. OWNER: withdraw 0.000001 with the next code c[4] | ok | no error | Success | PASS | [0xf5d378ab](https://explorer-test.qday.info/tx/0xf5d378ab27d0794fc652145ff9f074114d9ace3a127592e7bac60053414ef05e) |
| 7. REPLAY: the same code c[4] again | BadHashCode | BadHashCode | Reverted | PASS | [0xaf148f10](https://explorer-test.qday.info/tx/0xaf148f1028e8d65d89d35d04df52704442842c718c0e05838f0ae08140d105a4) |
| 7b. one code was used: remaining 3 | remaining=3 | remaining=3 | read | PASS | - |
| 8. OWNER: deposit 0.000001 back (free while locked) | ok | no error | Success | PASS | [0x7ea514c8](https://explorer-test.qday.info/tx/0x7ea514c8b92811eb041d4a30f2bfdfc0a08bee2ca9b3068bc20058d17732fb80) |
| 9. OWNER: disable the lock with the next code c[3] | ok | no error | Success | PASS | [0xb534d0e7](https://explorer-test.qday.info/tx/0xb534d0e75c893212c60c92751c431784bf641cec8fb7110937317b54c38bb314) |
| 9b. lock is off again | head=0 | head=0 | read | PASS | - |

**12 PASS, 0 FAIL**

Scope: this shows a key-only attacker cannot withdraw or add an agent while the lock is on. A code seen on the network before it is mined can be used once by whoever sees it first. It is not post-quantum security. Test network, test tokens.
