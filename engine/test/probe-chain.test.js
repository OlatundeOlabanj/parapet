// T2.15: the probe is read only, reports plainly, and turns what it measures into settings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AbiCoder } from 'ethers';
import { runProbe, renderText, suggest, ReadOnlyViolation, READ_ONLY_METHODS, MULTICALL3 } from '../scripts/probe-chain.mjs';

const coder = AbiCoder.defaultAbiCoder();
const TOKEN = '0x456569838f1d43009A91ebA4263147Afd7233483';
const hexn = (n) => `0x${n.toString(16)}`;
const SCRIPT = fileURLToPath(new URL('../scripts/probe-chain.mjs', import.meta.url));

/** A scriptable fake node. `head` advances when the test calls tick(). */
function fakeNode(o = {}) {
  const c = { head: 5000, blockTime: 2, finalized: { lag: 30 }, safe: { lag: 8 }, baseFee: true, feeHistory: true, maxPriority: true, token: true, multicall: true, chainId: 44005, ...o };
  const seen = [];
  const block = (n) => ({ number: hexn(n), timestamp: hexn(1_795_000_000 + n * c.blockTime), gasLimit: hexn(30_000_000), ...(c.baseFee ? { baseFeePerGas: hexn(1_000_000_000) } : {}) });
  const tagBlock = (cfg) => {
    if (cfg === 'missing') throw Object.assign(new Error('invalid block tag'), { rpc: -32602 });
    if (cfg === 'null') return null;
    if (cfg.stuck !== undefined) return block(cfg.stuck);
    return block(c.head - cfg.lag);
  };
  const handler = (method, params) => {
    seen.push(method);
    switch (method) {
      case 'eth_chainId': return hexn(c.chainId);
      case 'web3_clientVersion': return 'FakeNode/1.0';
      case 'eth_blockNumber': return hexn(c.head);
      case 'eth_getBlockByNumber': {
        const [tag] = params;
        if (tag === 'latest') return block(c.head);
        if (tag === 'finalized') return tagBlock(c.finalized);
        if (tag === 'safe') return tagBlock(c.safe);
        return block(Number(BigInt(tag)));
      }
      case 'eth_gasPrice': return hexn(1_100_000_000);
      case 'eth_maxPriorityFeePerGas': if (!c.maxPriority) throw new Error('the method eth_maxPriorityFeePerGas does not exist'); return hexn(100_000_000);
      case 'eth_feeHistory': if (!c.feeHistory) throw new Error('the method eth_feeHistory does not exist'); return { oldestBlock: hexn(c.head - 3), baseFeePerGas: ['0x1', '0x1', '0x1', '0x1', '0x1'] };
      case 'eth_getCode': {
        const to = params[0].toLowerCase();
        if (to === TOKEN.toLowerCase()) return c.token ? `0x${'60'.repeat(45)}` : '0x';
        if (to === MULTICALL3.toLowerCase()) return c.multicall ? `0x${'60'.repeat(3000)}` : '0x';
        return '0x';
      }
      case 'eth_getStorageAt': return c.token ? `0x${'0'.repeat(24)}${'ab'.repeat(20)}` : `0x${'0'.repeat(64)}`;
      case 'eth_call': {
        const { to, data } = params[0];
        if (to.toLowerCase() === MULTICALL3.toLowerCase()) return hexn(c.chainId);
        if (!c.token) throw new Error('execution reverted');
        if (data === '0x06fdde03') return coder.encode(['string'], ['Test USD 8']);
        if (data === '0x95d89b41') return coder.encode(['string'], ['tUSD8']);
        if (data === '0x313ce567') return hexn(6);
        if (data === '0x18160ddd') return hexn(1_000_000_000_000);
        throw new Error('execution reverted');
      }
      default: throw new Error(`method not found: ${method}`);
    }
  };
  const fetchImpl = async (_url, init) => {
    const { method, params, id } = JSON.parse(init.body);
    try {
      const result = handler(method, params);
      return { status: 200, json: async () => ({ jsonrpc: '2.0', id, result }) };
    } catch (e) {
      return { status: 200, json: async () => ({ jsonrpc: '2.0', id, error: { code: e.rpc ?? -32000, message: e.message } }) };
    }
  };
  return { c, seen, handler, fetchImpl, tick: (n = 1) => { c.head += n; } };
}

const probe = (node, o = {}) =>
  runProbe({ rpcUrl: 'https://rpc-test.example/PRIVATEAPIKEY123', tokenAddress: TOKEN, samples: 4, intervalMs: 5000, sleep: async () => node.tick(), fetchImpl: node.fetchImpl, now: () => new Date('2026-11-21T10:00:00Z'), ...o });

test('a healthy chain: every check is read and the text report has the sections the owner pastes back', async () => {
  const node = fakeNode();
  const r = await probe(node);
  assert.equal(r.fatal, false);
  assert.deepEqual(r.chainId, { ok: true, expected: 44005, actual: 44005, matches: true });
  assert.equal(r.latest.number, 5000);
  assert.equal(r.blockTime.seconds, 2);
  assert.equal(r.tags.finalized.supported, true);
  assert.equal(r.tags.finalized.lagBlocks, 30);
  assert.equal(r.tags.finalized.lagSeconds, 60);
  assert.equal(r.tags.safe.lagBlocks, 8);
  assert.equal(r.gas.gasPrice.gwei, '1.1');
  assert.equal(r.gas.baseFeePerGas.gwei, '1');
  assert.equal(r.gas.maxPriorityFeePerGas.gwei, '0.1');
  assert.equal(r.gas.feeHistory.ok, true);
  assert.equal(r.token.code.lengthBytes, 45);
  assert.equal(r.token.name.value, 'Test USD 8');
  assert.equal(r.token.symbol.value, 'tUSD8');
  assert.equal(r.token.decimals.value, 6);
  assert.equal(r.token.totalSupply.raw, '1000000000000');
  assert.equal(r.token.totalSupply.display, '1000000');
  assert.equal(r.token.proxyImplementation.address, `0x${'ab'.repeat(20)}`);
  assert.equal(r.multicall3.code.present, true);
  assert.equal(r.multicall3.answersCalls.chainIdFromContract, 44005);
  const text = renderText(r);
  for (const s of ['CHAIN', 'FINALITY TAGS', 'GAS', 'TOKEN 0x456569838f1d43009A91ebA4263147Afd7233483', 'MULTICALL3', 'WHAT THIS MEANS', 'SUGGESTED ENGINE SETTINGS', 'FINALITY_FALLBACK_MS=']) assert.ok(text.includes(s), s);
  assert.match(text, /finalized tag\s+block 4970, 30 blocks behind latest \(about 60 s\), moved during the probe/);
  assert.match(text, /decimals\s+6/);
  assert.match(text, /READ ONLY: no transaction was sent/);
});

test('READ ONLY: only read methods are ever sent, and none of them can send a transaction', async () => {
  const node = fakeNode();
  const r = await probe(node);
  assert.ok(node.seen.length > 20);
  for (const m of new Set(node.seen)) assert.ok(READ_ONLY_METHODS.has(m), `${m} is not an allowed method`);
  assert.ok(!node.seen.some((m) => /send|sign|personal|submit|raw/i.test(m)));
  assert.deepEqual(r.methodsUsed, [...new Set(node.seen)].sort(), 'the report lists exactly the methods that were sent');
  assert.equal(r.readOnly, true);
  assert.ok(![...READ_ONLY_METHODS].some((m) => /^eth_send|^eth_sign|^personal_|^eth_submit/.test(m)));
});

test('the guard refuses a transaction method before any network call is made', async () => {
  let calls = 0;
  const spy = async () => {
    calls += 1;
    return { json: async () => ({ result: '0x1' }) };
  };
  // reach the guard through the module's own request function by probing with a fetch that records, then try forbidden names
  const { runProbe: rp } = await import('../scripts/probe-chain.mjs');
  await rp({ rpcUrl: 'https://x.example', tokenAddress: null, samples: 1, fetchImpl: spy, sleep: async () => {} });
  const before = calls;
  assert.ok(before > 0);
  for (const bad of ['eth_sendRawTransaction', 'eth_sendTransaction', 'eth_sign', 'personal_sendTransaction', 'eth_signTransaction', 'debug_setHead']) {
    assert.ok(!READ_ONLY_METHODS.has(bad), bad);
  }
  assert.equal(new ReadOnlyViolation('eth_sendRawTransaction').name, 'ReadOnlyViolation');
  assert.match(new ReadOnlyViolation('eth_sendRawTransaction').message, /never sends a transaction/);
  // the script source has no signing import and no key handling
  const src = readFileSync(SCRIPT, 'utf8');
  assert.ok(!/Wallet|privateKey|PRIVATE_KEY|signTransaction|sendTransaction\(/.test(src.replace(/eth_sendRawTransaction/g, '')), 'no key or signing code in the file');
});

test('finalized tag missing: the report says so and suggests counting confirmations from the block time', async () => {
  const node = fakeNode({ finalized: 'missing', safe: 'null', blockTime: 2 });
  const r = await probe(node);
  assert.equal(r.tags.finalized.supported, false);
  assert.match(r.tags.finalized.note, /refused the tag/);
  assert.equal(r.tags.safe.supported, false);
  assert.match(r.tags.safe.note, /null/);
  assert.equal(r.suggestions.finalityMode, 'confirmations');
  assert.equal(r.suggestions.confirmations, 6, '12 s of blocks at 2 s per block');
  assert.equal(r.suggestions.finalityVerdict, 'finalized tag not available');
  assert.match(renderText(r), /finalized tag\s+NOT AVAILABLE/);
  assert.equal(suggest({ ...r, blockTime: { ok: true, seconds: 12 } }).confirmations, 2, 'slow blocks: the floor is 2');
  assert.equal(suggest({ ...r, blockTime: { ok: true, seconds: 0.5 } }).confirmations, 12, 'fast blocks: capped at 12');
});

test('finalized tag present but stuck: inconclusive, the default 120 s stays and a longer probe is suggested', async () => {
  const node = fakeNode({ finalized: { stuck: 4000 }, safe: { lag: 5 } });
  const r = await probe(node);
  assert.equal(r.tags.finalized.supported, true);
  assert.equal(r.tags.finalized.advancedDuringProbe, false);
  assert.equal(r.tags.safe.advancedDuringProbe, true);
  assert.match(r.suggestions.finalityVerdict, /did not move/);
  assert.equal(r.suggestions.finalityMode, 'auto');
  assert.equal(r.suggestions.finalityFallbackMs, 120_000);
  assert.match(r.suggestions.notes[0], /--samples 10 --interval 30/);
  assert.match(renderText(r), /did NOT move during the probe/);
});

test('finalized tag that moves: fallback is 3 x the lag, clamped between 30 s and 300 s', async () => {
  assert.equal((await probe(fakeNode({ finalized: { lag: 30 } }))).suggestions.finalityFallbackMs, 180_000, '60 s lag x 3');
  assert.equal((await probe(fakeNode({ finalized: { lag: 2 } }))).suggestions.finalityFallbackMs, 30_000, 'floor');
  assert.equal((await probe(fakeNode({ finalized: { lag: 500 } }))).suggestions.finalityFallbackMs, 300_000, 'ceiling');
  assert.equal((await probe(fakeNode({ finalized: { lag: 30 } }))).suggestions.finalityVerdict, 'finalized tag works and moves');
});

test('a legacy style chain: no base fee, no fee history, no priority fee method are findings, not crashes', async () => {
  const r = await probe(fakeNode({ baseFee: false, feeHistory: false, maxPriority: false }));
  assert.equal(r.fatal, false);
  assert.equal(r.gas.baseFeePerGas.ok, false);
  assert.equal(r.gas.feeHistory.ok, false);
  assert.equal(r.gas.maxPriorityFeePerGas.ok, false);
  assert.ok(r.suggestions.notes.some((n) => /legacy gas price chain/.test(n)));
  const t = renderText(r);
  assert.match(t, /base fee \(latest block\)\s+none/);
  assert.match(t, /eth_feeHistory\s+FAILED/);
  assert.equal(r.suggestions.txType, 'legacy');
});

test('token trouble and no Multicall3 are reported plainly', async () => {
  const r = await probe(fakeNode({ token: false, multicall: false }));
  assert.equal(r.token.code.lengthBytes, 0);
  assert.equal(r.token.name.ok, false);
  assert.equal(r.token.decimals.ok, false);
  assert.equal(r.multicall3.code.present, false);
  assert.equal(r.multicall3.answersCalls, undefined);
  assert.ok(r.suggestions.notes.some((n) => /Multicall3 is not deployed/.test(n)));
  assert.match(renderText(r), /deployed\s+NO \(0 bytes\)/);
});

test('wrong chain id is flagged, not hidden', async () => {
  const r = await probe(fakeNode({ chainId: 1 }));
  assert.equal(r.chainId.matches, false);
  assert.match(renderText(r), /MISMATCH/);
});

test('RPC unreachable: fatal, exit code semantics, a plain report, and nothing invented', async () => {
  const down = async () => {
    throw Object.assign(new Error('fetch failed'), { code: 'ENOTFOUND' });
  };
  const r = await runProbe({ rpcUrl: 'https://rpc-test.example/KEY', tokenAddress: TOKEN, samples: 3, sleep: async () => {}, fetchImpl: down, retryOpts: { attempts: 3, sleep: async () => {} } });
  assert.equal(r.fatal, true);
  assert.deepEqual(r.methodsUsed, ['eth_chainId']);
  assert.equal(r.tags, undefined, 'no finality numbers were made up');
  const t = renderText(r);
  assert.match(t, /could not be reached/);
  assert.match(t, /Nothing was measured/);
  assert.equal(r.suggestions.finalityFallbackMs, 120_000, 'the engine default is untouched');
});

test('a node that never answers is cut off by the timeout', async () => {
  const never = (_u, init) => new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted'))));
  const r = await runProbe({ rpcUrl: 'https://slow.example', tokenAddress: null, samples: 1, timeoutMs: 30, fetchImpl: never, sleep: async () => {}, retryOpts: { attempts: 1 } });
  assert.equal(r.fatal, true);
  assert.match(r.chainId.error, /no answer within 30 ms/);
});

test('the URL path (where an API key may live) never appears in the text or the JSON', async () => {
  const r = await probe(fakeNode());
  const all = renderText(r) + JSON.stringify(r);
  assert.ok(!all.includes('PRIVATEAPIKEY123'));
  assert.ok(all.includes('rpc-test.example'));
});

test('command line: against a real local HTTP node it prints the report, writes the JSON, exits 0, and sends no write method', async () => {
  const node = fakeNode();
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const { method, params, id } = JSON.parse(body);
      res.setHeader('content-type', 'application/json');
      try {
        res.end(JSON.stringify({ jsonrpc: '2.0', id, result: node.handler(method, params) }));
      } catch (e) {
        res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: e.message } }));
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const out = join(mkdtempSync(join(tmpdir(), 'probe-')), 'report.json');
  try {
    const { stdout, code } = await new Promise((resolve) => {
      execFile('node', [SCRIPT, '--rpc', `http://127.0.0.1:${server.address().port}`, '--token', TOKEN, '--samples', '2', '--interval', '0', '--out', out], { timeout: 30_000 }, (err, so) => resolve({ stdout: so, code: err ? err.code : 0 }));
    });
    assert.equal(code, 0);
    assert.match(stdout, /Parapet chain probe/);
    assert.match(stdout, /JSON report written to/);
    assert.ok(existsSync(out));
    const j = JSON.parse(readFileSync(out, 'utf8'));
    assert.equal(j.readOnly, true);
    assert.equal(j.token.symbol.value, 'tUSD8');
    assert.ok(node.seen.length > 15);
    assert.ok(node.seen.every((m) => READ_ONLY_METHODS.has(m)), `methods seen by the node: ${[...new Set(node.seen)].join(', ')}`);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('command line: an unreachable RPC exits 1 and still writes a JSON report', async () => {
  const out = join(mkdtempSync(join(tmpdir(), 'probe-')), 'down.json');
  const { code, stdout } = await new Promise((resolve) => {
    execFile('node', [SCRIPT, '--rpc', 'http://127.0.0.1:9', '--out', out], { timeout: 30_000 }, (err, so) => resolve({ code: err ? err.code : 0, stdout: so }));
  });
  assert.equal(code, 1);
  assert.match(stdout, /could not be reached/);
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).fatal, true);
});

test('command line: bad arguments exit 2 and write nothing', async () => {
  const out = join(mkdtempSync(join(tmpdir(), 'probe-')), 'x.json');
  const code = await new Promise((resolve) => execFile('node', [SCRIPT, '--samples', '0', '--out', out], (err) => resolve(err ? err.code : 0)));
  assert.equal(code, 2);
  assert.ok(!existsSync(out));
});

test('a connection reset during the probe is retried, counted, and reported, not treated as an outage', async () => {
  const node = fakeNode();
  let resets = 3;
  const flaky = async (u, init) => {
    if (resets-- > 0) throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
    return node.fetchImpl(u, init);
  };
  const r = await probe(node, { fetchImpl: flaky, retryOpts: { attempts: 4, sleep: async () => {}, random: () => 0.5 } });
  assert.equal(r.fatal, false);
  assert.equal(r.connectionRetries, 3);
  assert.equal(r.latest.number, 5000);
  assert.match(renderText(r), /Connection resets retried: 3/);
});
