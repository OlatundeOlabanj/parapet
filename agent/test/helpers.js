// Full stack on the mock chain: engine, registry, in process merchant, agent runner.
import { makeApp, OWNER, PAYEE, PAYEE_NAME } from '../../engine/test/helpers.js';
import { Merchant } from '../../merchant/src/merchant.js';
import { AgentRunner } from '../src/runner.js';
import { createLlm } from '../src/llm.js';
import { checkPayee } from '../../engine/src/payee-check.js';

export { OWNER, PAYEE, PAYEE_NAME };
export const MERCHANT_BASE = 'http://merchant.test';

export async function makeStack({ llm = createLlm({ mock: true }), runnerConfig = {}, slowSleep = false, merchantConfig = {}, appOptions = {} } = {}) {
  const services = {};
  const app = await makeApp({ services, ...appOptions });
  const merchant = new Merchant({
    vault: app.vault,
    clock: app.clock,
    config: { name: PAYEE_NAME, payee: PAYEE, chainId: 44005, token: app.provider.vault.tokenAddress, ttlSeconds: 600, ...merchantConfig },
  });
  const stubFetch = async (url, opts = {}) => {
    const u = new URL(url);
    if (u.origin !== MERCHANT_BASE) throw Object.assign(new Error('fetch failed'), { code: 'NETWORK_ERROR' });
    const headers = Object.fromEntries(Object.entries(opts.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const out = await merchant.handle('GET', u.pathname, headers);
    return { status: out.status, ok: out.status < 300, json: async () => out.body };
  };
  const sleep = async (ms) => {
    app.clock.t += ms;
    app.provider.mine();
    if (slowSleep) await new Promise((r) => setImmediate(r)); // lets a test act between polls
  };
  const runner = new AgentRunner({
    engine: app.engine,
    vault: app.vault,
    payeeChecker: ({ name, address }) => checkPayee({ registry: app.registry, name, address }),
    llm,
    store: app.store,
    fetch: stubFetch,
    clock: app.clock,
    sleep,
    config: {
      chainId: 44005,
      vault: app.provider.vault.address,
      token: app.provider.vault.tokenAddress,
      agent: app.wallet.address,
      approvalWaitMs: 20_000,
      pollMs: 1000,
      ...runnerConfig,
    },
  });
  services.agent = runner;
  const body = (over = {}) => ({ owner: OWNER, merchantUrl: MERCHANT_BASE, resource: 'market-brief', hostile: false, ...over });
  const runToEnd = async (over) => {
    const { runId } = runner.start(body(over));
    await runner.idle();
    return runner.get(runId);
  };
  return { ...app, merchant, runner, stubFetch, body, runToEnd };
}
