#!/usr/bin/env node
// Read only checks against the real RPC. No key needed, nothing is sent. Run it and paste the output back:
// it settles the facts the build sandbox could not measure.
import { JsonRpcProvider } from 'ethers';
import { loadConfig, hostOf } from '../src/config.js';

const c = loadConfig({ ...process.env, MODE: 'mock' });
const p = new JsonRpcProvider(c.rpc, c.chainId, { staticNetwork: true, batchMaxCount: 1 });
const out = [];
const check = async (name, fn) => {
  try {
    const r = await fn();
    out.push({ name, ok: r?.ok !== false, ...(typeof r === 'object' ? r : { value: r }) });
  } catch (e) {
    out.push({ name, ok: false, error: String(e?.shortMessage ?? e?.message ?? e).slice(0, 160) });
  }
};
console.log(`rpc host: ${hostOf(c.rpc)}  expected chain id: ${c.chainId}`);
let head = 0;
await check('chain id', async () => {
  const n = await p.send('eth_chainId', []);
  return { value: parseInt(n, 16), ok: parseInt(n, 16) === c.chainId };
});
await check('block number', async () => {
  head = await p.getBlockNumber();
  return { value: head };
});
await check('block time vs this machine (seconds apart)', async () => {
  const b = await p.getBlock('latest');
  const skew = Math.abs(Math.floor(Date.now() / 1000) - Number(b.timestamp));
  return { value: skew, ok: skew < 120 };
});
await check('gas price (wei), legacy path', async () => ({ value: String((await p.getFeeData()).gasPrice) }));
await check('eip1559 fee data present', async () => {
  const f = await p.getFeeData();
  return { value: f.maxFeePerGas != null, note: 'informational: the engine sends legacy transactions by default' };
});
for (const [label, a] of [['vault code', c.vault], ['registry code', c.registry], ['tUSD8 code', c.token]]) {
  await check(label, async () => {
    if (!a) return { ok: false, error: 'address not set yet' };
    return { value: (await p.getCode(a)).length > 2 ? 'present' : 'EMPTY', ok: (await p.getCode(a)).length > 2 };
  });
}
await check('finalized block tag', async () => {
  const b = await p.getBlock('finalized');
  return { value: b ? `block ${b.number}, ${head - b.number} behind head` : 'null' , ok: Boolean(b) };
});
await check('eth_getLogs over 1000 blocks', async () => {
  const to = head;
  const from = Math.max(0, to - 999);
  await p.getLogs({ address: c.token, fromBlock: from, toBlock: to });
  return { value: 'a 1000 block range works' };
});
await check('eth_getLogs over 1001+ blocks is refused (expected)', async () => {
  try {
    await p.getLogs({ address: c.token, fromBlock: Math.max(0, head - 5000), toBlock: head });
    return { value: 'NOT refused: the 1000 block limit may have changed, the engine pages anyway', ok: true };
  } catch (e) {
    return { value: `refused as expected: ${String(e?.shortMessage ?? e?.message).slice(0, 100)}` };
  }
});
console.log(JSON.stringify(out, null, 2));
process.exit(out.every((x) => x.ok) ? 0 : 1);
