// Live mode: the same cases against the deployed contracts on the real testnet, with tiny amounts.
//   bash integration/run.sh --live
// Refuses to run unless config/addresses.json has deployed addresses and deploy blocks, the chain id
// matches, the code at the addresses matches this repo, the owner can pay for it all, and the planned
// spend is under 1 tUSD8. Keys: the owner comes from an encrypted Foundry keystore, the agent from
// AGENT_PRIVATE_KEY in integration/.env. No key, password or keystore content is ever printed or written.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, abis, Contract, Wallet, JsonRpcProvider } from './chain.mjs';
import { assembleWorld, LegacyWallet, sleep } from './world.mjs';
import { loadConfig } from '../../engine/src/config.js';
import { nameHash } from '../../engine/src/names.js';
import { CASES } from './cases.mjs';

export const ONE_TUSD8 = 1_000_000n;
export class Refusal extends Error {}

// ---------------------------------------------------------------- secrets never reach the screen or a file
const secrets = new Set();
export function addSecret(s) {
  if (!s) return;
  secrets.add(String(s));
  if (/^0x[0-9a-fA-F]{64}$/.test(s)) secrets.add(String(s).slice(2));
}
const scrub = (text) => {
  let out = String(text);
  for (const s of secrets) if (s.length >= 6) out = out.split(s).join('[redacted]');
  return out;
};
export function installRedaction() {
  for (const stream of [process.stdout, process.stderr]) {
    const orig = stream.write.bind(stream);
    stream.write = (chunk, ...rest) => orig(typeof chunk === 'string' ? scrub(chunk) : chunk, ...rest);
  }
}
export const safe = scrub;

// ---------------------------------------------------------------- small helpers
export function parseDotEnv(text) {
  const out = {};
  for (const line of text.split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

async function readHidden(prompt) {
  if (!process.stdin.isTTY) throw new Refusal('OWNER_KEYSTORE_PASSWORD_FILE is not set and there is no terminal to ask for the password. Set the file name or run this in a terminal.');
  process.stdout.write(prompt);
  return new Promise((res) => {
    let buf = '';
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    const onData = (c) => {
      for (const ch of c) {
        if (ch === '\r' || ch === '\n') {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off('data', onData);
          process.stdout.write('\n');
          res(buf);
          return;
        }
        if (ch === '\u0003') process.exit(130);
        if (ch === '\u007f') buf = buf.slice(0, -1);
        else buf += ch;
      }
    };
    process.stdin.on('data', onData);
  });
}

const fmt = (units) => `${(Number(units) / 1e6).toFixed(6)} tUSD8`;
const fmtNative = (wei) => `${(Number(wei) / 1e18).toFixed(6)}`;
const hostOnly = (u) => {
  try {
    return new URL(u).host;
  } catch {
    return 'unknown';
  }
};
const isLoopback = (u) => /^(127\.|localhost|\[::1\])/.test(hostOnly(u));

// ---------------------------------------------------------------- the plan, from the cases themselves
export function plan(unit) {
  const submittedUnits = CASES.reduce((s, c) => s + (c.units?.submitted ?? 0), 0);
  const spendUnits = CASES.reduce((s, c) => s + (c.units?.spend ?? 0), 0);
  return { submitted: BigInt(submittedUnits) * unit, spend: BigInt(spendUnits) * unit, perCase: CASES.map((c) => ({ id: c.id, title: c.title, submitted: BigInt(c.units?.submitted ?? 0) * unit, spend: BigInt(c.units?.spend ?? 0) * unit })) };
}

// ---------------------------------------------------------------- preflight and world
export async function buildLiveWorld({ args, env = process.env }) {
  const cfgPath = resolve(ROOT, args.config ?? 'config/addresses.json');
  const say = (s) => console.log(s);

  // 1. Refuse first, before anything is read or asked: nothing deployed, nothing to test.
  const file = existsSync(cfgPath) ? JSON.parse(readFileSync(cfgPath, 'utf8')) : null;
  const ct = file?.contracts ?? {};
  const missing = [];
  if (!ct.PayeeRegistry?.address) missing.push('PayeeRegistry address');
  if (!ct.AllowanceVault?.address) missing.push('AllowanceVault address');
  if (!ct.tUSD8?.address) missing.push('tUSD8 address');
  if (missing.length) {
    throw new Refusal(
      `REFUSING TO RUN LIVE: ${cfgPath.replace(ROOT + '/', '')} has no deployed ${missing.join(', ')}.\n` +
        'Deploy first (contracts/DEPLOY.md), then write the addresses with: python3 contracts/script/update-addresses.py\n' +
        'Nothing was sent and no key was read.',
    );
  }
  if (ct.PayeeRegistry?.deployBlock == null || ct.AllowanceVault?.deployBlock == null) {
    throw new Refusal('REFUSING TO RUN LIVE: deployBlock is missing in config/addresses.json. python3 contracts/script/update-addresses.py fills it. Log reads need it, QDay limits them to 1,000 blocks.');
  }

  // 2. Configuration. Only these names are taken from the environment. Contract addresses are NOT
  //    overridable here, so a stray variable can never point a live run at some other contract.
  const dot = existsSync(resolve(ROOT, 'integration/.env')) ? parseDotEnv(readFileSync(resolve(ROOT, 'integration/.env'), 'utf8')) : {};
  const get = (k) => env[k] ?? dot[k];
  const cfg = loadConfig({ MODE: 'mock', RPC_URL: get('RPC_URL'), EXPLORER_URL: get('EXPLORER_URL'), TX_TYPE: get('TX_TYPE'), FINALITY_MODE: get('FINALITY_MODE'), CONFIRMATIONS: get('CONFIRMATIONS') }, { addressesPath: cfgPath });
  const unit = BigInt(get('LIVE_UNIT') ?? 2000);
  const fallbackMs = Number(get('LIVE_FINALITY_FALLBACK_MS') ?? 30_000);

  const needNames = [];
  const agentKey = get('AGENT_PRIVATE_KEY');
  if (!agentKey || !/^0x[0-9a-fA-F]{64}$/.test(agentKey)) needNames.push('AGENT_PRIVATE_KEY (in integration/.env, 0x plus 64 hex characters)');
  if (!get('OWNER_KEYSTORE')) needNames.push('OWNER_KEYSTORE (a Foundry keystore name or a file path)');
  if (needNames.length) throw new Refusal(`REFUSING TO RUN LIVE: missing ${needNames.join('; ')}.\nSee integration/.env.example. Nothing was sent.`);
  addSecret(agentKey);

  const p = plan(unit);
  if (p.submitted >= ONE_TUSD8) throw new Refusal(`REFUSING TO RUN LIVE: the plan would submit ${fmt(p.submitted)}, the limit is under 1 tUSD8. Lower LIVE_UNIT.`);

  // 3. Chain checks, read only.
  const provider = new JsonRpcProvider(cfg.rpc, cfg.chainId, { staticNetwork: true, batchMaxCount: 1 });
  const chainId = Number(BigInt(await provider.send('eth_chainId', [])));
  if (chainId !== cfg.chainId) throw new Refusal(`REFUSING TO RUN LIVE: the RPC reports chain id ${chainId}, config/addresses.json says ${cfg.chainId}.`);
  const head = await provider.getBlockNumber();
  const gp = BigInt((await provider.getFeeData()).gasPrice ?? 0n);
  for (const [label, a] of [['PayeeRegistry', cfg.registry], ['AllowanceVault', cfg.vault], ['tUSD8', cfg.token]]) {
    if ((await provider.getCode(a)).length <= 2) throw new Refusal(`REFUSING TO RUN LIVE: no contract code at ${label} ${a} on chain ${chainId}.`);
  }
  const A = abis();
  const vaultRead = new Contract(cfg.vault, A.vault, provider);
  if ((await vaultRead.token()).toLowerCase() !== cfg.token.toLowerCase()) throw new Refusal('REFUSING TO RUN LIVE: the vault holds a different token than config/addresses.json says.');
  if ((await vaultRead.registry()).toLowerCase() !== cfg.registry.toLowerCase()) throw new Refusal('REFUSING TO RUN LIVE: the vault points at a different registry than config/addresses.json says.');

  // 4. The deployed code must be this repo's code.
  let bytecode = 'skipped (--no-bytecode-check)';
  if (!args.noBytecodeCheck) {
    const r = spawnSync('bash', ['contracts/script/verify-bytecode.sh', '--registry', cfg.registry, '--vault', cfg.vault, '--rpc', cfg.rpc], { cwd: ROOT, encoding: 'utf8' });
    const last = (r.stdout.trim().split('\n').pop() ?? '').trim();
    if (r.status !== 0) throw new Refusal(`REFUSING TO RUN LIVE: the code on chain does not match this checkout.\n${r.stdout}${r.stderr}\nCheck out the commit listed in docs/DEPLOYMENTS.md, or pass --no-bytecode-check if you know why.`);
    bytecode = last;
  }

  // 5. Keys. The owner is an encrypted keystore, never a bare key.
  const hooks = { gasPrice: async () => (BigInt((await provider.getFeeData()).gasPrice) * 125n) / 100n };
  const ks = get('OWNER_KEYSTORE');
  const ksPath = existsSync(ks) ? ks : resolve(homedir(), '.foundry/keystores', ks);
  if (!existsSync(ksPath)) throw new Refusal(`REFUSING TO RUN LIVE: OWNER_KEYSTORE "${ks}" is not a file and not in ~/.foundry/keystores.`);
  let pw;
  if (get('OWNER_KEYSTORE_PASSWORD_FILE')) {
    const pf = get('OWNER_KEYSTORE_PASSWORD_FILE');
    if (!existsSync(pf)) throw new Refusal('REFUSING TO RUN LIVE: OWNER_KEYSTORE_PASSWORD_FILE does not exist.');
    pw = readFileSync(pf, 'utf8').replace(/\r?\n$/, '');
  } else pw = await readHidden('Owner keystore password (not shown): ');
  addSecret(pw);
  let ownerBase;
  try {
    ownerBase = await Wallet.fromEncryptedJson(readFileSync(ksPath, 'utf8'), pw);
  } catch {
    throw new Refusal('REFUSING TO RUN LIVE: the keystore could not be decrypted (wrong password or not a keystore).');
  }
  addSecret(ownerBase.privateKey);
  const owner = new LegacyWallet(ownerBase.privateKey, provider, hooks);
  const agentWallet = new LegacyWallet(agentKey, provider, hooks);
  if (agentWallet.address === owner.address) throw new Refusal('REFUSING TO RUN LIVE: the agent key and the owner key are the same address.');

  // 6. Money. Everything is read before anything is sent.
  const token = new Contract(cfg.token, A.token, provider);
  const [ownerNative, ownerToken, vaultBal, agentNative] = [await provider.getBalance(owner.address), BigInt(await token.balanceOf(owner.address)), BigInt(await vaultRead.balanceOf(owner.address)), await provider.getBalance(agentWallet.address)];
  const ag = await vaultRead.getAgent(owner.address, agentWallet.address);
  if (ag.revoked) throw new Refusal('REFUSING TO RUN LIVE: this AGENT_PRIVATE_KEY was revoked by the owner earlier. A revoked key can never be used again, make a new one (cd engine && npm run keygen).');
  const snapshot = ag.exists ? { rules: { dailyBudget: ag.rules.dailyBudget, perPaymentCap: ag.rules.perPaymentCap, approvalThreshold: ag.rules.approvalThreshold, expiry: ag.rules.expiry } } : null;

  const gasFund = (n) => {
    const raw = (BigInt(n) * 350_000n + 150_000n) * gp * 150n / 100n;
    const cap = BigInt(get('LIVE_MAX_NATIVE_FUND_WEI') ?? 500_000_000_000_000_000n);
    return raw > cap ? cap : raw;
  };
  const freshAgents = CASES.filter((c) => c.units?.freshAgent).length;
  const needOwner = 130n * 150_000n * gp * 130n / 100n + gasFund(3) + BigInt(freshAgents) * gasFund(4) + 2n * gasFund(5);
  const refuse = [];
  if (vaultBal < p.submitted) refuse.push(`the owner's vault balance is ${fmt(vaultBal)}, below the ${fmt(p.submitted)} this run may send. Deposit more (cast send the vault deposit).`);
  if (ownerNative < needOwner) refuse.push(`the owner has ${fmtNative(ownerNative)} native, this run needs about ${fmtNative(needOwner)} for gas (gas price ${gp} wei). Get more from the faucet.`);
  if (get('LIVE_MIN_NATIVE_WEI') && ownerNative < BigInt(get('LIVE_MIN_NATIVE_WEI'))) refuse.push('the owner native balance is below LIVE_MIN_NATIVE_WEI.');

  say('\n=== LIVE RUN PREFLIGHT (read only so far) ===');
  say(`chain id ${chainId}   rpc host ${hostOnly(cfg.rpc)}${isLoopback(cfg.rpc) ? '   (LOOPBACK: a local node, NOT the QDay testnet)' : ''}   head block ${head}   gas price ${gp} wei`);
  say(`vault ${cfg.vault}\nregistry ${cfg.registry}\ntoken ${cfg.token}`);
  say(`code check: ${bytecode}`);
  say(`owner ${owner.address}   native ${fmtNative(ownerNative)}   tUSD8 in wallet ${fmt(ownerToken)}   tUSD8 in vault ${fmt(vaultBal)}`);
  say(`agent ${agentWallet.address}   native ${fmtNative(agentNative)}   registered with the vault: ${ag.exists ? 'yes (its rules are restored at the end)' : 'no (it is registered for the test and left with tiny rules)'}`);
  say(`unit ${unit} base units (${fmt(unit)})   engine finality fallback ${fallbackMs / 1000} s   tx type ${cfg.txType}`);
  say(`PLAN: at most ${fmt(p.submitted)} in payment requests, counting the ones that will be blocked. Tokens expected to leave the vault: ${fmt(p.spend)}. Limit: under 1 tUSD8. Leftovers are swept back to the owner.`);
  for (const c of p.perCase) if (c.submitted) say(`   ${c.id}  ${fmt(c.submitted).padStart(15)} submitted, ${fmt(c.spend).padStart(15)} expected out   ${c.title}`);
  if (refuse.length) throw new Refusal(`REFUSING TO RUN LIVE: ${refuse.join(' ')}`);
  if (args.preflightOnly) return { preflightOnly: true };

  // 7. Throwaway payee (merchant) with a name made for this run, and a throwaway attacker address.
  const runId = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12) + Math.random().toString(36).slice(2, 5);
  const merchantName = `Acme Data ${runId.slice(-5)} Ltd`;
  const payee = new LegacyWallet(Wallet.createRandom().privateKey, provider, hooks);
  addSecret(payee.privateKey);
  const attacker = Wallet.createRandom();
  const registry = new Contract(cfg.registry, A.registry, payee);
  const deployBlock = Number(ct.AllowanceVault.deployBlock);
  const registryBlock = Number(ct.PayeeRegistry.deployBlock);

  const world = await assembleWorld({
    provider, owner, payee, attacker, dep: { token: cfg.token, registry: cfg.registry, vault: cfg.vault }, A, merchantName, unit, live: true,
    fromBlock: deployBlock, eventsFrom: head, registryFromBlock: registryBlock, explorer: cfg.explorer, hooks, chainId, merchantTtl: 900,
  });
  hooks.noteTx = (h, i) => world.noteTx(h, i);
  Object.assign(world, {
    rpcUrl: cfg.rpc, agentWallet, allowed: [], cleanupNotes: [], runId, cfgPath, plan: p, startedAt: new Date(), bytecode,
    submitLimit: (p.submitted * 120n) / 100n, // the guard stops the run if it would pass the plan by more than 20 percent
    gp, snapshot, agentStart: { native: agentNative, vault: vaultBal, ownerNative, ownerToken },
    engineOptions: { pollMs: 2000, stuckAfterMs: 120_000, giveUpAfterMs: 900_000, maxReplacements: 2, txType: cfg.txType, finalityMode: cfg.finalityMode, confirmations: cfg.confirmations, finalityFallbackMs: fallbackMs },
    gasFund: async (n) => gasFund(n),
    async ensureAgentGas(n) {
      const have = await provider.getBalance(agentWallet.address);
      const want = gasFund(n) * 2n;
      if (have >= want) return;
      await (await owner.sendTransaction({ to: agentWallet.address, value: want - have })).wait();
    },
    fundings: [],
  });

  // Fund and register the throwaway merchant.
  await world.fundNative(payee.address, gasFund(3));
  await (await registry.register(nameHash(merchantName), merchantName)).wait();
  if ((await vaultRead.registry()) && (await new Contract(cfg.registry, A.registry, provider).payeeOf(nameHash(merchantName))).toLowerCase() !== payee.address.toLowerCase()) {
    throw new Error('the merchant name was not registered to the merchant address');
  }
  world.throwaways.push(payee);

  // Cleanup runs when the world closes, even after a failed case.
  world.closeHooks.push(async () => {
    const note = (s) => world.cleanupNotes.push(s);
    // a. tokens the throwaway merchant received go back to the owner
    try {
      const bal = BigInt(await token.balanceOf(payee.address));
      if (bal > 0n) {
        await (await new Contract(cfg.token, A.token, payee).transfer(owner.address, bal)).wait();
        note(`merchant tokens swept back to the owner: ${fmt(bal)}`);
      } else note('merchant held no tokens');
    } catch (e) {
      note(`WARNING could not sweep the merchant tokens (${safe(String(e?.shortMessage ?? e?.message ?? e)).slice(0, 120)}). They are held by ${payee.address}, its key is gone with this run.`);
    }
    // b. allowlist entries made for this run are removed
    for (const a of world.allowed) {
      try {
        await (await world.vaultOwner.setPayeeAllowed(a.agent, a.payee, false)).wait();
      } catch {
        note(`WARNING could not remove allowlist entry ${a.payee} for agent ${a.agent}`);
      }
    }
    if (world.allowed.length) note(`allowlist entries removed: ${world.allowed.length}`);
    // c. the shared agent gets its old rules back
    try {
      const now = await world.chainNow();
      if (snapshot) {
        const exp = BigInt(snapshot.rules.expiry) > BigInt(now) ? snapshot.rules.expiry : BigInt(now + 86_400);
        await (await world.vaultOwner.setAgent(agentWallet.address, { ...snapshot.rules, expiry: exp })).wait();
        note(`agent ${agentWallet.address} rules restored${exp !== BigInt(snapshot.rules.expiry) ? ' (the old expiry had passed, set to 24 h from now)' : ''}`);
      } else note(`agent ${agentWallet.address} was new to the vault and keeps the test rules (daily ${fmt(world.defaultDaily)}); revoke it or change the rules if that is not wanted`);
    } catch (e) {
      note(`WARNING could not restore the agent rules (${safe(String(e?.shortMessage ?? e?.message ?? e)).slice(0, 120)})`);
    }
    // d. leftover gas money in the throwaway wallets goes back
    const price = (await provider.getFeeData()).gasPrice;
    for (const w of world.throwaways) {
      try {
        const bal = await provider.getBalance(w.address);
        const fee = 21_000n * ((price * 125n) / 100n);
        if (bal > fee * 3n) {
          await (await w.sendTransaction({ to: owner.address, value: bal - fee, gasLimit: 21_000n })).wait();
        }
      } catch {
        /* dust is fine */
      }
    }
    note('leftover gas money in the throwaway wallets swept back to the owner (best effort)');
    world.agentEnd = { ownerNative: await provider.getBalance(owner.address), vault: BigInt(await vaultRead.balanceOf(owner.address)), ownerToken: BigInt(await token.balanceOf(owner.address)) };
  });
  return world;
}

// ---------------------------------------------------------------- report
export function writeLiveReport(world, rows, outPath) {
  const ex = (world.explorer ?? '').replace(/\/$/, '');
  const link = (kind, v) => (ex && !isLoopback(world.rpcUrl) ? `[${v.slice(0, 10)}...${v.slice(-6)}](${ex}/${kind}/${v})` : `${v} (local node, no explorer)`);
  const pass = rows.filter((r) => r.result === 'PASS').length;
  const fail = rows.length - pass;
  const end = world.agentEnd;
  const st = world.agentStart;
  const lines = [];
  lines.push(`# Live integration run${isLoopback(world.rpcUrl) ? ' (REHEARSAL on a local node, NOT the QDay testnet)' : ''}`, '');
  lines.push(`**Result: ${pass} PASS, ${fail} FAIL.** ${fail ? 'See the failures below.' : ''}`, '');
  lines.push(`- Started (UTC): ${world.startedAt.toISOString()}   run id: \`${world.runId}\``);
  lines.push(`- Chain id ${world.chainId}, RPC host \`${hostOnly(world.rpcUrl)}\`${isLoopback(world.rpcUrl) ? ' (loopback)' : ''}`);
  lines.push(`- Repo commit: \`${spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim()}\`   code check: ${world.bytecode}`);
  lines.push(`- Vault ${link('address', world.dep.vault)}, registry ${link('address', world.dep.registry)}, token ${link('address', world.dep.token)}`);
  lines.push(`- Owner ${link('address', world.owner.address)}, agent ${link('address', world.agentWallet.address)}, throwaway merchant ${link('address', world.payee.address)} (name "${world.merchantName}")`);
  lines.push(`- Engine: tx type ${world.engineOptions.txType}, finality mode ${world.engineOptions.finalityMode}, fallback ${world.engineOptions.finalityFallbackMs / 1000} s, confirmations ${world.engineOptions.confirmations}`, '');
  lines.push('## Money', '');
  lines.push(`- Planned: at most ${fmt(world.plan.submitted)} in requests (counting blocked ones), ${fmt(world.plan.spend)} expected to leave the vault. Requests actually sent by the harness: ${fmt(world.submitted)}.`);
  if (end) {
    lines.push(`- Vault balance: ${fmt(st.vault)} before, ${fmt(end.vault)} after (${fmt(st.vault - end.vault)} used).`);
    lines.push(`- Owner wallet tUSD8: ${fmt(st.ownerToken)} before, ${fmt(end.ownerToken)} after (swept back from the merchant).`);
    lines.push(`- Owner native (gas): ${fmtNative(st.ownerNative)} before, ${fmtNative(end.ownerNative)} after.`);
  }
  lines.push('', '## Cases', '', '| ID | Case | Result | Evidence |', '|---|---|---|---|');
  for (const r of rows) lines.push(`| ${r.id} | ${r.title} | ${r.result} | ${safe(r.detail.split('\n')[0]).replace(/\|/g, '/').slice(0, 300)} |`);
  lines.push('', '## Transactions', '');
  const byCase = new Map();
  for (const t of world.txlog) byCase.set(t.caseId ?? 'setup', [...(byCase.get(t.caseId ?? 'setup') ?? []), t]);
  for (const [id, txs] of byCase) lines.push(`- **${id}**: ${txs.map((t) => link('tx', t.hash)).join(', ')}`);
  if (fail) {
    lines.push('', '## Failures', '');
    for (const r of rows.filter((x) => x.result === 'FAIL')) lines.push(`### ${r.id} ${r.title}`, '', '```', safe(r.detail).slice(0, 1500), '```', '');
  }
  lines.push('', '## Cleanup', '', ...(world.cleanupNotes ?? []).map((n) => `- ${n}`), '');
  lines.push('No private key, password or keystore content is printed or written by this tool. Test network and fake data only.', '', 'Made by TJS Code', '');
  writeFileSync(outPath, safe(lines.join('\n')));
}
