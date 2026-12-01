// Engine HTTP API (INTERFACES section 8 and 1.2). Plain Node http, JSON in and out, no framework.
// Error body everywhere: {"error":{"code","message","simulated"}}. simulated is false except for the chaos switch.
import http from 'node:http';
import { getAddress } from 'ethers';
import { AppError } from './util.js';
import { asBytes32 } from './keys.js';
import { ATTACKS } from './attacks.js';
import { BLOCK_REASON } from './abi.js';
import { checkPayee } from './payee-check.js';
import { revocationProof } from './revocation.js';
import { receiptsToCsv } from 'parapet-sdk';

const MAX_BODY = 64 * 1024;

export function errorBody(code, message, simulated = false) {
  return { error: { code, message, simulated } };
}

export class EngineApi {
  /**
   * @param {object} o
   * @param {import('./tx-engine.js').TxEngine} o.engine
   * @param {import('./rpc.js').Rpc} o.rpc
   * @param {import('./chaos.js').Chaos} o.chaos
   * @param {import('./vault-events.js').VaultEvents} [o.vaultEvents]
   * @param {import('./registry.js').RegistryClient} [o.registry]
   * @param {object} o.config {chainId, explorer, vault, registry, token, backend, merchantUrl, merchantPayee, merchantName, agent, corsOrigin}
   * @param {{agent?: object, redteam?: object}} [o.services] agent runner (T2.9) and red team (T2.10)
   */
  constructor({ engine, rpc, chaos, vaultEvents = null, registry = null, proof = null, shield = null, notifier = null, pq = null, relayer = null, config, services = {} }) {
    Object.assign(this, { engine, rpc, chaos, vaultEvents, registry, proof, shield, notifier, pq, relayer, config, services });
  }

  // ------------------------------------------------------------------ handlers

  async health() {
    const d = this.rpc.describe();
    let blockNumber = null;
    let status = 'ok';
    try {
      blockNumber = await this.rpc.getBlockNumber();
    } catch {
      status = 'degraded'; // the RPC did not answer, the engine itself is up
    }
    const rpcEndpoints = [{ role: 'primary', host: this.config.rpcHosts?.primary ?? 'unknown' }];
    if (d.secondary === 'configured') rpcEndpoints.push({ role: 'secondary', host: this.config.rpcHosts?.secondary ?? 'unknown' });
    return {
      status,
      chainId: this.config.chainId,
      blockNumber,
      rpcEndpoints,
      secondaryRpc: d.secondary, // "configured" or "not configured", never invented
      chaos: this.chaos.state(),
    };
  }

  configBody() {
    const c = this.config;
    return {
      chainId: c.chainId,
      vault: c.vault,
      registry: c.registry,
      token: c.token,
      explorer: c.explorer,
      defaults: {
        backend: c.backend, // "live" or "mock". Everything under mock is simulated
        tokenDecimals: 6,
        agent: c.agent,
        relayer: c.relayer ?? { enabled: false },
        merchantUrl: c.merchantUrl,
        merchantName: c.merchantName,
        merchantPayee: c.merchantPayee,
        ...(c.mockOwner ? { mockOwner: c.mockOwner } : {}), // mock backend only: the simulated owner to use in the UI
        ...(c.movedExample ? { movedExample: c.movedExample } : {}), // mock backend only: a labelled demo name that moved to a new address
        txType: this.engine.opts.txType,
        rpc: { ...this.rpc.stats(), secondary: this.rpc.describe().secondary },
        logs: c.logs ?? { mode: 'rpc' },
        ...(c.shield ? { shield: c.shield } : {}),
        finality: this.engine.finalityInfo(),
      },
    };
  }

  async createPayment(body) {
    const snap = await this.engine.submit(body);
    return { status: 202, body: snap };
  }

  getPayment(key) {
    let k;
    try {
      k = asBytes32(key, 'idempotencyKey');
    } catch {
      throw new AppError('invalid_request', 'The idempotency key must be 0x plus 64 hex characters.');
    }
    const v = this.engine.get(k);
    if (!v) throw new AppError('not_found', 'No payment with this idempotency key.', { status: 404 });
    return v;
  }

  /** GET /api/payments?owner=0x... Chain events plus the engine's own log. */
  async listPayments(query, { csv = false } = {}) {
    let owner;
    try {
      owner = getAddress(String(query.get('owner')).toLowerCase());
    } catch {
      throw new AppError('invalid_request', 'owner must be a valid address, for example ?owner=0x2222...');
    }
    const max = csv ? 1000 : 200;
    const limit = Math.min(Math.max(parseInt(query.get('limit') ?? (csv ? '500' : '50'), 10) || (csv ? 500 : 50), 1), max);
    const rows = new Map();
    let chainRows = [];
    if (this.vaultEvents) {
      try {
        chainRows = await this.vaultEvents.list({ owner, reasonNames: BLOCK_REASON, limit: csv ? 2000 : 500 });
      } catch {
        chainRows = []; // chain unreadable: still show what the engine itself knows
      }
    }
    const byReceipt = new Map();
    const mine = this.engine.store.all('payments').filter((r) => r.owner === owner);
    for (const r of mine) byReceipt.set(r.receiptId, r.idempotencyKey);
    for (const r of chainRows) {
      const key = `${r.status === 'Blocked' ? 'b' : 'p'}:${r.txHash}:${r.logIndex}`;
      rows.set(key, {
        idempotencyKey: r.idempotencyKey ?? byReceipt.get(r.receiptId) ?? null,
        receiptId: r.receiptId,
        status: r.status,
        reason: r.reason,
        ...(csv ? { blockReason: r.blockReason ?? null } : {}),
        reasonHash: r.reasonHash,
        amount: r.amount,
        payee: r.payee,
        createdAt: r.createdAt,
        txHash: r.txHash,
      });
    }
    // Engine records the chain does not show yet (in flight) or never will (failed).
    const onChain = new Set(chainRows.map((r) => r.idempotencyKey ?? byReceipt.get(r.receiptId)));
    for (const r of mine) {
      if (onChain.has(r.idempotencyKey)) continue;
      rows.set(`e:${r.recordId}`, {
        idempotencyKey: r.idempotencyKey,
        receiptId: r.receiptId,
        status: r.state === 'failed' ? 'Failed' : r.paymentStatus ?? 'InFlight',
        reason: r.state === 'failed' ? r.error : null,
        reasonHash: r.reasonHash,
        amount: r.amount,
        payee: r.payee,
        createdAt: Math.floor(r.createdAt / 1000),
        txHash: r.attempts.at(-1)?.txHash ?? null,
      });
    }
    return [...rows.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
  }

  /** INTERFACES 1.25: one row per receipt, the owner's own receipts. */
  async receiptsCsv(query) {
    const rows = await this.listPayments(query, { csv: true });
    const owner = getAddress(String(query.get('owner')).toLowerCase());
    const nameByReceipt = new Map();
    for (const r of this.engine.store.all('payments')) if (r.owner === owner && r.payeeName) nameByReceipt.set(r.receiptId, r.payeeName);
    const nameByPayee = new Map((this.registry ? [...this.registry.names.values()] : []).map((n) => [n.payee, n.displayName]));
    const receipts = rows.map((r) => ({ ...r, payeeName: nameByReceipt.get(r.receiptId) ?? nameByPayee.get(r.payee) ?? '' }));
    return receiptsToCsv(receipts, { explorer: this.config.explorer });
  }

  async payeeCheck(query) {
    if (!this.registry) throw new AppError('registry_not_configured', 'No registry address is configured, so names cannot be checked.', { status: 503 });
    try {
      return await checkPayee({ registry: this.registry, name: query.get('name'), address: query.get('address'), pq: this.pq });
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError('chain_unreachable', 'The registry could not be read. Try again in a moment.', { status: 502 });
    }
  }

  setChaos(body) {
    return this.chaos.set(body ?? {});
  }

  attacks() {
    const list = this.services.redteam?.attacks?.() ?? ATTACKS;
    return { attacks: list.map((a) => ({ ...a, simulated: this.config.backend === 'mock' })) };
  }

  // ------------------------------------------------------------------ routing

  /** Returns {status, body}. */
  async handle(method, pathname, query, body) {
    try {
      if (method === 'OPTIONS') return { status: 204, body: null };
      const m = (re) => re.exec(pathname);
      if (pathname === '/api/health' || pathname === '/health') return await only(method, 'GET', async () => ({ status: 200, body: await this.health() }));
      if (pathname === '/api/config') return await only(method, 'GET', async () => ({ status: 200, body: this.configBody() }));
      if (pathname === '/api/payments') {
        if (method === 'POST') return await this.createPayment(body);
        if (method === 'GET') return { status: 200, body: await this.listPayments(query) };
        return notAllowed();
      }
      if (pathname === '/api/receipts.csv') {
        return await only(method, 'GET', async () => ({ status: 200, contentType: 'text/csv; charset=utf-8', headers: { 'Content-Disposition': 'attachment; filename="parapet-receipts.csv"' }, body: await this.receiptsCsv(query) }));
      }
      let r = m(/^\/api\/payments\/([^/]+)$/);
      if (r) return await only(method, 'GET', async () => ({ status: 200, body: this.getPayment(r[1]) }));
      if (pathname === '/api/payee/check') return await only(method, 'GET', async () => ({ status: 200, body: await this.payeeCheck(query) }));
      if (pathname === '/api/payee/statement') {
        return await only(method, 'POST', async () => {
          if (!this.pq) throw new AppError('not_available', 'Post-quantum payee statements are not enabled on this engine (no PayeeKeys address is set).', { status: 501 });
          try {
            return { status: 200, body: await this.pq.submit(body ?? {}) };
          } catch (e) {
            if (e instanceof AppError) throw e;
            throw new AppError('chain_unreachable', 'The key commitment could not be read. Try again in a moment.', { status: 502 });
          }
        });
      }
      if (pathname === '/api/proof') {
        return await only(method, 'GET', async () => {
          if (!this.proof) throw new AppError('not_available', 'The proof feed is not available in this build.', { status: 501 });
          return { status: 200, body: await this.proof.build() };
        });
      }
      if (pathname.startsWith('/api/notify/')) {
        if (!this.notifier) return { status: 501, body: errorBody('not_available', 'Notifications are not available in this build.') };
        if (pathname === '/api/notify/config') return await only(method, 'GET', async () => ({ status: 200, body: this.notifier.publicConfig() }));
        if (pathname === '/api/notify/test') return await only(method, 'POST', async () => ({ status: 200, body: await this.notifier.test() }));
        if (pathname === '/api/notify/subscribe') {
          if (method === 'POST') return { status: 200, body: this.notifier.subscribe(body) };
          if (method === 'DELETE') return { status: 200, body: this.notifier.unsubscribe(body?.endpoint) };
          return notAllowed();
        }
      }
      if (pathname === '/api/revocation') {
        return await only(method, 'GET', async () => {
          if (!this.vaultEvents) throw new AppError('not_available', 'The vault events index is not attached, so nothing can be read.', { status: 503 });
          try {
            return { status: 200, body: await revocationProof({ vault: this.vaultEvents.vault, rpc: this.rpc, logReader: this.vaultEvents.logReader, agent: query.get('agent'), explorer: this.config.explorer, fromBlock: this.vaultEvents.fromBlock }) };
          } catch (e) {
            if (e instanceof AppError) throw e;
            throw new AppError('chain_unreachable', 'The chain could not be read. Nothing was sent. Try again in a moment.', { status: 502 });
          }
        });
      }
      if (pathname === '/api/relay/status') {
        return await only(method, 'GET', async () => {
          if (!this.relayer) return { status: 200, body: { enabled: false, message: 'Gasless relaying is off. Set RELAYER_KEY to a wallet that holds only network gas.' } };
          return { status: 200, body: await this.relayer.status() };
        });
      }
      if (pathname === '/api/relay/pay') {
        return await only(method, 'POST', async () => {
          if (!this.relayer) throw new AppError('not_available', 'Gasless relaying is off on this engine. Set RELAYER_KEY to enable it.', { status: 501 });
          const out = await this.relayer.relay(body);
          return { status: out.status === 'pending' ? 202 : 200, body: { ...out, simulated: this.config.backend !== 'live' } };
        });
      }
      if (pathname === '/api/shield/check') {
        return await only(method, 'GET', async () => {
          if (!this.shield) throw new AppError('not_available', 'The payee shield is not available in this build.', { status: 501 });
          return { status: 200, body: await this.shield.check({ address: query.get('address'), owner: query.get('owner'), name: query.get('name') }) };
        });
      }
      if (pathname === '/api/chaos') return await only(method, 'POST', async () => ({ status: 200, body: this.setChaos(body) }));
      if (pathname === '/api/redteam/attacks') return await only(method, 'GET', async () => ({ status: 200, body: this.attacks() }));
      if (pathname === '/api/redteam/run') {
        return await only(method, 'POST', async () => {
          if (!this.services.redteam) throw new AppError('not_available', 'The red team runner is not available in this build.', { status: 501 });
          return { status: 200, body: await this.services.redteam.run(body ?? {}) };
        });
      }
      if (pathname === '/api/agent/runs') {
        return await only(method, 'POST', async () => {
          if (!this.services.agent) throw new AppError('not_available', 'The agent runner is not available in this build.', { status: 501 });
          return { status: 202, body: await this.services.agent.start(body ?? {}) };
        });
      }
      r = m(/^\/api\/agent\/runs\/([^/]+)$/);
      if (r) {
        return await only(method, 'GET', async () => {
          if (!this.services.agent) throw new AppError('not_available', 'The agent runner is not available in this build.', { status: 501 });
          const run = this.services.agent.get(decodeURIComponent(r[1]));
          if (!run) throw new AppError('not_found', 'No run with this id.', { status: 404 });
          return { status: 200, body: run };
        });
      }
      return { status: 404, body: errorBody('not_found', 'No such endpoint.') };
    } catch (e) {
      if (e instanceof AppError) return { status: e.status, body: errorBody(e.code, e.message, e.simulated) };
      console.error('engine api error:', e?.message ?? e);
      return { status: 500, body: errorBody('internal_error', 'Something went wrong in the engine.') };
    }
  }

  server() {
    return http.createServer(async (req, res) => {
      const cors = {
        'Access-Control-Allow-Origin': this.config.corsOrigin ?? '*',
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      };
      const send = (status, body, extra = null) => {
        if (extra?.contentType && typeof body === 'string' && status < 300) {
          res.writeHead(status, { 'Content-Type': extra.contentType, ...(extra.headers ?? {}), ...cors });
          return res.end(body);
        }
        if (status === 204) {
          res.writeHead(204, cors);
          return res.end();
        }
        res.writeHead(status, { 'Content-Type': 'application/json', ...cors });
        res.end(JSON.stringify(body));
      };
      let body;
      if (req.method === 'POST' || req.method === 'DELETE') {
        try {
          body = await readJson(req);
        } catch (e) {
          return send(e.status ?? 400, errorBody(e.code ?? 'invalid_json', e.message));
        }
      }
      const url = new URL(req.url, 'http://local');
      const out = await this.handle(req.method, url.pathname, url.searchParams, body);
      send(out.status, out.body, out);
    });
  }
}

async function only(method, want, fn) {
  if (method !== want) return notAllowed();
  return fn();
}
const notAllowed = () => ({ status: 405, body: errorBody('method_not_allowed', 'That method is not supported on this endpoint.') });

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('Request body is too large.'), { code: 'body_too_large', status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (text.trim() === '') return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(Object.assign(new Error('The request body is not valid JSON.'), { code: 'invalid_json', status: 400 }));
      }
    });
    req.on('error', reject);
  });
}
