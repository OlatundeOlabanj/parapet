// Live hash lock test on a vault. Run by the owner:  bash integration/lock-live.sh [--config config/addresses.v2.json] [--out integration/last-lock-run-v2.md]
// It locks the OWNER's own vault balance with a fresh hash chain, tries four attacks that must fail ON CHAIN (the failed
// transactions are mined and show Reverted on the explorer), spends one code the right way, shows that a replayed code fails,
// then disables the lock again with the next code. Cost: gas only, plus 0.000001 tUSD8 withdrawn and returned.
// It never prints a key, a password or a lock code. The codes are written to a 0600 file outside the repository and deleted at the end.
import { existsSync, readFileSync, writeFileSync, unlinkSync, chmodSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { ZeroHash, Interface, hexlify, randomBytes } from 'ethers';
import { ROOT, Wallet, JsonRpcProvider, Contract } from './chain.mjs';
import { LegacyWallet } from './world.mjs';
import { Refusal, addSecret, installRedaction, parseDotEnv, safe } from './live.mjs';
import { generateHashChain, setHashLockArgs } from '../../sdk/src/hashlock.js';

const ABI = JSON.parse(readFileSync(resolve(ROOT, 'contracts/abi/AllowanceVault.json'), 'utf8'));
const iface = new Interface(ABI);

/** Core, no keystore, so it can be rehearsed on a local chain. */
export async function runLockTest({ provider, owner, vaultAddress, chainId, explorer, say = () => {}, codesFile, whileLocked = null }) {
  const vault = new Contract(vaultAddress, ABI, owner);
  const rows = [];
  const send = async (name, fn, expect) => {
    // 1. ask the node what would happen, to get the exact error name
    let predicted = 'no error';
    try { await fn.staticCall(); } catch (e) { predicted = (e?.revert?.name) || iface.parseError(e?.data ?? '0x')?.name || 'reverted'; }
    // 2. send it anyway with a fixed gas limit so a failure is mined and visible
    const tx = await fn.send({ gasLimit: 400_000n });
    let rc; try { rc = await tx.wait(); } catch (e) { rc = e?.receipt; if (!rc) throw e; }
    const ok = rc.status === 1;
    const pass = expect === 'ok' ? ok : (!ok && predicted === expect);
    rows.push({ name, expect, predicted, mined: ok ? 'Success' : 'Reverted', hash: tx.hash, block: rc.blockNumber, pass });
    say(`${pass ? 'PASS' : 'FAIL'}  ${name}  expected ${expect}, node said ${predicted}, mined ${ok ? 'Success' : 'Reverted'}  ${tx.hash}`);
    return rc;
  };
  const me = await owner.getAddress();
  const lockNow = await vault.hashLockOf(me);
  if (lockNow[0] !== ZeroHash) throw new Refusal('REFUSING: this owner already has a hash lock on this vault. Disable it first.');
  const bal = BigInt(await vault.balanceOf(me));
  if (bal < 10n) throw new Refusal('REFUSING: the owner needs at least 0.00001 tUSD8 in this vault for the test. Deposit first.');

  // codes: fresh secret, chain of 6 (4 usable + proof + reserved), threshold 1 so every approval is gated
  const chain = generateHashChain({ secret: hexlify(randomBytes(32)), length: 6, chainId, vault: vaultAddress, owner: me });
  writeFileSync(codesFile, JSON.stringify({ note: 'Parapet live lock test codes. Delete after the run.', codes: chain.codes }), { mode: 0o600 }); chmodSync(codesFile, 0o600);
  for (const c of chain.codes) addSecret(c);
  const [codeOf] = [(i) => chain.codes[i]];

  const call = (m, ...a) => ({ staticCall: () => vault[m].staticCall(...a), send: (o) => vault[m](...a, o) });
  // Safety net: whatever fails after the lock is on, try to switch it off with the next code so the owner is never left locked.
  // The codes file is kept on a failure (0600, outside the repo) so the owner can still recover by hand.
  const ensureUnlocked = async () => {
    const now = await vault.hashLockOf(me);
    if (now[0] === ZeroHash) return;
    const next = Number(now[1]);
    const tx = await vault.setHashLock(ZeroHash, 0, 0n, chain.codes[next], ZeroHash, { gasLimit: 400_000n });
    await tx.wait();
    say(`SAFETY: the lock was still on after a failure, switched off with code c[${next}] ${tx.hash}`);
  };
  try {
  await send('1. owner sets the lock (6 codes, threshold 1)', call('setHashLock', ...setHashLockArgs({ chain, threshold: 1n })), 'ok');
  let l = await vault.hashLockOf(me);
  rows.push({ name: '1b. lock is on: head is the proof, 4 usable codes', expect: 'head=c[5], remaining=4', predicted: `remaining=${l[1]}`, mined: 'read', hash: '-', block: '-', pass: l[0] === codeOf(5) && Number(l[1]) === 4 });

  const attacker = '0x' + '00'.repeat(19) + 'ad';
  const rules = { dailyBudget: 1000000n, perPaymentCap: 1000000n, approvalThreshold: 1000000n, expiry: BigInt(Math.floor(Date.now() / 1000) + 3600) };
  await send('2. ATTACK: withdraw 0.000001 with no code', call('withdraw', 1n), 'HashLockRequired');
  await send('3. ATTACK: add an agent with no code', call('setAgent', attacker, rules), 'HashLockRequired');
  await send('4. ATTACK: withdraw with a made-up code', call('withdrawWithCode', 1n, '0x' + 'ab'.repeat(32)), 'BadHashCode');
  await send('5. ATTACK: withdraw with the public proof c[5]', call('withdrawWithCode', 1n, codeOf(5)), 'BadHashCode');
  // Extension point: more attacks while the lock is on and the next code is still c[4]. They must all fail and must not use a code.
  if (whileLocked) await whileLocked({ send, call, codeOf, vault, me, chain, rows });
  await send('6. OWNER: withdraw 0.000001 with the next code c[4]', call('withdrawWithCode', 1n, codeOf(4)), 'ok');
  await send('7. REPLAY: the same code c[4] again', call('withdrawWithCode', 1n, codeOf(4)), 'BadHashCode');
  l = await vault.hashLockOf(me);
  rows.push({ name: '7b. one code was used: remaining 3', expect: 'remaining=3', predicted: `remaining=${l[1]}`, mined: 'read', hash: '-', block: '-', pass: Number(l[1]) === 3 });
  // put the 1 unit back (deposit is free while locked)
  const token = new Contract(await vault.token(), ['function approve(address,uint256) returns (bool)'], owner);
  await (await token.approve(vaultAddress, 1n)).wait();
  await send('8. OWNER: deposit 0.000001 back (free while locked)', call('deposit', 1n), 'ok');
  // disable with the next code c[3]
  await send('9. OWNER: disable the lock with the next code c[3]', call('setHashLock', ZeroHash, 0, 0n, codeOf(3), ZeroHash), 'ok');
  l = await vault.hashLockOf(me);
  rows.push({ name: '9b. lock is off again', expect: 'head=0', predicted: l[0] === ZeroHash ? 'head=0' : 'head set', mined: 'read', hash: '-', block: '-', pass: l[0] === ZeroHash });
  } catch (e) {
    try { await ensureUnlocked(); } catch (e2) { say(`WARNING: could not switch the lock off: ${safe(e2?.message ?? e2)}. Codes file kept at ${codesFile}`); }
    throw e;
  }
  try { unlinkSync(codesFile); } catch {}
  return { rows, me, chain: { anchor: chain.anchor, length: chain.length } };
}

export function report({ rows, vaultAddress, chainId, me, anchor, explorer }) {
  const pass = rows.filter((r) => r.pass).length;
  const L = [`# Live hash lock test (${new Date().toISOString()})`, '', `Chain ${chainId}. Vault ${vaultAddress}. Owner ${me}. Lock anchor ${anchor} (the codes are not recorded).`, '',
    'The ATTACK rows are transactions sent by the owner key WITHOUT the right code. They are mined and show Reverted on the explorer: that is the proof.', '',
    '| Step | Expected | Node said | Mined | Result | Transaction |', '|---|---|---|---|---|---|'];
  for (const r of rows) L.push(`| ${r.name} | ${r.expect} | ${r.predicted} | ${r.mined} | ${r.pass ? 'PASS' : 'FAIL'} | ${r.hash === '-' ? '-' : `[${r.hash.slice(0, 10)}](${explorer}/tx/${r.hash})`} |`);
  L.push('', `**${pass} PASS, ${rows.length - pass} FAIL**`, '', 'Scope: this shows a key-only attacker cannot withdraw or add an agent while the lock is on. A code seen on the network before it is mined can be used once by whoever sees it first. It is not post-quantum security. Test network, test tokens.');
  return safe(L.join('\n'));
}

export async function readHidden(prompt) {
  if (!process.stdin.isTTY) throw new Refusal('No terminal to ask for the keystore password. Set OWNER_KEYSTORE_PASSWORD_FILE or run in a terminal.');
  process.stdout.write(prompt);
  return new Promise((res) => {
    let buf = ''; process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8');
    const onData = (c) => { for (const ch of c) { if (ch === '\r' || ch === '\n') { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', onData); process.stdout.write('\n'); res(buf); return; } if (ch === '\u0003') process.exit(130); if (ch === '\u007f') buf = buf.slice(0, -1); else buf += ch; } };
    process.stdin.on('data', onData);
  });
}

async function main() {
  installRedaction();
  const argv = process.argv.slice(2); const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const cfgPath = resolve(ROOT, arg('--config', 'config/addresses.v2.json')); const out = resolve(ROOT, arg('--out', 'integration/last-lock-run-v2.md'));
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')); const vaultAddress = cfg.contracts.AllowanceVault.address;
  const dot = existsSync(resolve(ROOT, 'integration/.env')) ? parseDotEnv(readFileSync(resolve(ROOT, 'integration/.env'), 'utf8')) : {};
  const get = (k) => process.env[k] ?? dot[k];
  const rpc = get('RPC_URL') || cfg.rpcUrl || cfg.rpc || 'https://rpc-test.qday.info';
  const provider = new JsonRpcProvider(rpc); const chainId = Number((await provider.getNetwork()).chainId);
  if (chainId !== (cfg.chainId ?? 44005)) throw new Refusal(`REFUSING: RPC chain id ${chainId} does not match the config.`);
  const ks = get('OWNER_KEYSTORE'); if (!ks) throw new Refusal('REFUSING: OWNER_KEYSTORE is not set (integration/.env).');
  const ksPath = existsSync(ks) ? ks : resolve(homedir(), '.foundry/keystores', ks);
  const pw = get('OWNER_KEYSTORE_PASSWORD_FILE') ? readFileSync(get('OWNER_KEYSTORE_PASSWORD_FILE'), 'utf8').replace(/\r?\n$/, '') : await readHidden('Owner keystore password (not shown): ');
  addSecret(pw);
  let base; try { base = await Wallet.fromEncryptedJson(readFileSync(ksPath, 'utf8'), pw); } catch { throw new Refusal('REFUSING: the keystore could not be decrypted.'); }
  addSecret(base.privateKey);
  const owner = new LegacyWallet(base.privateKey, provider, { gasPrice: async () => (BigInt((await provider.getFeeData()).gasPrice) * 125n) / 100n });
  const explorer = (cfg.explorerUrl || 'https://explorer-test.qday.info').replace(/\/$/, '');
  console.log(`vault ${vaultAddress}   owner ${owner.address}   chain ${chainId}`);
  const codesFile = resolve(tmpdir(), `parapet-lock-codes-${Date.now()}.json`);
  const res = await runLockTest({ provider, owner, vaultAddress, chainId, explorer, say: (s) => console.log(s), codesFile });
  writeFileSync(out, report({ rows: res.rows, vaultAddress, chainId, me: res.me, anchor: res.chain.anchor, explorer }) + '\n');
  const bad = res.rows.filter((r) => !r.pass).length;
  console.log(`\n${res.rows.length - bad} PASS, ${bad} FAIL. Wrote ${out}`);
  process.exit(bad ? 1 : 0);
}
if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) main().catch((e) => { console.error(e instanceof Refusal ? e.message : `lock test failed: ${safe(e?.message ?? e)}`); process.exit(1); });
