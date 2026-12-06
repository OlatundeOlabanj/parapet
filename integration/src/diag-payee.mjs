// Read only. No keys, nothing is sent. Times the engine's payee check (case C03's last step) against the deployed registry.
//   node integration/src/diag-payee.mjs
import { readFileSync } from 'node:fs';
import { applyNetworkFix } from '../../sdk/src/net.js';
import { LogReader } from '../../sdk/src/log-reader.js';
import { JsonRpcProvider } from './chain.mjs';
import { Rpc } from '../../engine/src/rpc.js';
import { RegistryClient } from '../../engine/src/registry.js';
import { checkPayee } from '../../engine/src/payee-check.js';

applyNetworkFix();
const file = JSON.parse(readFileSync(new URL('../../config/addresses.json', import.meta.url), 'utf8'));
const rpcUrl = file.rpc ?? 'https://rpc-test.qday.info';
const explorer = file.explorer ?? 'https://explorer-test.qday.info';
const reg = file.contracts.PayeeRegistry;
const rpc = new Rpc({ primary: new JsonRpcProvider(rpcUrl, 44005, { staticNetwork: true, batchMaxCount: 1 }) });
const t0 = Date.now();
const say = (...a) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)} s`, ...a);
const logReader = new LogReader({ rpc, explorerUrl: explorer, retry: { attempts: 3 }, log: (...a) => say('log reader:', ...a) });
const registry = new RegistryClient({ address: reg.address, rpc, fromBlock: Number(reg.deployBlock), logReader });
setInterval(() => say('still waiting; explorer requests', logReader.stats.explorerRequests, 'rpc range reads', logReader.stats.rpcCalls), 15000).unref();
try {
  say('reading the registry history from block', reg.deployBlock, 'rpc', rpcUrl, 'explorer', explorer);
  const names = await registry.registrations();
  say('names read:', names.length, 'source:', registry.lastRead?.source, 'explorer error:', registry.lastRead?.explorerError ?? 'none');
  const r = await checkPayee({ registry, name: names.at(-1)?.displayName ?? 'Acme Data Ltd', address: '0x000000000000000000000000000000000000dEaD' });
  say('payee check:', r.onChainStatus, r.verdict);
  say('RESULT: OK');
} catch (e) {
  say('RESULT: FAILED', e?.shortMessage ?? e?.message, e?.cause?.code ?? e?.code ?? '');
}
process.exit(0);
