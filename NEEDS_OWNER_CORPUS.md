# Owner: run the attack corpus once (about 10 minutes)

Run each command by itself, from the repo root, in a terminal. Nothing here prints a key.

**1. Get the branch** (after the controller merged PR "acc1/corpus"; otherwise `git checkout acc1/corpus`):
```
cd ~/parapet && git pull
```

**2. Check `integration/.env`** has these three lines (the file is git-ignored). `parapet-deployer` is the keystore name:
```
OWNER_KEYSTORE=parapet-deployer
AGENT_PRIVATE_KEY=0x...the agent key you already use for the live run...
RPC_URL=https://rpc-test.qday.info
```

**3. Check only, sends nothing.** You are asked for the keystore password (not shown):
```
bash integration/attack-corpus.sh --preflight-only
```
It must end with `preflight OK, nothing was sent`. It refuses if the owner has under 0.06 tQDAY, under 0.02 tUSD8 in the vault, or a hash lock is on.

**4. The run** (sends about 190 transactions, uses under 0.05 tQDAY of gas, moves under 0.01 tUSD8 and puts it back):
```
bash integration/attack-corpus.sh
```
Do not stop it halfway. It ends with `187 of 187 attacks as expected` and writes `integration/last-corpus-run-v2.md` and `.json`. If it prints rows that failed, still send me the files. If it is cut off while the hash lock is on, see "Recovery" in `integration/README.md`.

**5. Re-check from the chain, no key:**
```
bash integration/corpus-rerun.sh
```
It must end with `RESULT: MATCH`.

**6. Hand over** the two files `integration/last-corpus-run-v2.md` and `integration/last-corpus-run-v2.json` to the controller (commit them on a branch or paste them in the chat).
