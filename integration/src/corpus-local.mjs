// Rehearsal of the attack corpus on a local anvil (instant mining, shanghai) with the real contracts. Used by the test
// and by hand:  node integration/src/corpus-local.mjs   Nothing here touches a real network. All keys are throwaway.
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { Wallet, Contract, JsonRpcProvider } from 'ethers';
import { startAnvil, deployAll, abis } from './chain.mjs';
import { LegacyWallet } from './world.mjs';
import { runCorpus } from './attack-corpus.mjs';

export async function rehearse({ port = 18601, say = () => {}, vaultTokens = 500_000n } = {}) {
  const anvil = await startAnvil({ port, blockTime: 0 });
  try {
    const d = await deployAll(anvil.url);
    // No result caching: with instant mining a cached nonce would be stale one transaction later.
    const provider = new JsonRpcProvider(anvil.url, undefined, { staticNetwork: true, cacheTimeout: -1 });
    const hooks = { gasPrice: async () => 1_000_000_000n };
    const ownerKey = Wallet.createRandom().privateKey; const agentKey = Wallet.createRandom().privateKey;
    const owner = new LegacyWallet(ownerKey, provider, hooks); const agent = new LegacyWallet(agentKey, provider, hooks);
    await d.fund(owner.address); await d.fund(agent.address);
    const A = abis();
    const token = new Contract(d.token, A.token, owner);
    await (await token.mint(owner.address, 2_000_000n)).wait();
    await (await token.approve(d.vault, vaultTokens)).wait();
    await (await new Contract(d.vault, A.vault, owner).deposit(vaultTokens)).wait();
    const advance = async (s) => { await provider.send('evm_increaseTime', [Math.ceil(s)]); await provider.send('evm_mine', []); };
    const chainId = Number((await provider.getNetwork()).chainId);
    const codesFile = resolve(tmpdir(), `parapet-corpus-rehearsal-codes-${Date.now()}.json`);
    const ctx = { provider, owner, agent, vaultAddress: d.vault, registryAddress: d.registry, tokenAddress: d.token, chainId, explorer: null, say, gasPrice: 1_000_000_000n, advance, codesFile, local: true };
    const result = await runCorpus(ctx);
    return { result, ctx, anvil };
  } catch (e) {
    await anvil.stop(); throw e;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const { summarize, buildReport } = await import('./attack-corpus.mjs');
  const { result, ctx, anvil } = await rehearse({ say: (s) => console.log(s) });
  const s = summarize(result.rows);
  console.log(JSON.stringify({ attacks: s.attacks, passed: s.attacksPassed, failed: s.failed, enough: s.enough, perCat: Object.fromEntries(Object.entries(s.perCat).map(([k, v]) => [k, v.attempts])) }));
  console.log(String(result.money.nativeNet), String(result.money.tokenNetLost), String(result.money.tokensMovedGross));
  await anvil.stop();
  process.exit(s.allPass ? 0 : 1);
}
