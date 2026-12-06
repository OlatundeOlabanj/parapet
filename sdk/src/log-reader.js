// Explorer first log reader (T2.16). Reading a long history over RPC is slow because eth_getLogs is capped at 1,000
// blocks per call on Aevum. The explorer's logs API has no block range cap, so:
//   1. ask the explorer for everything up to (head minus fillBlocks), in pages of 1,000 logs
//   2. read the newest `fillBlocks` blocks over RPC, because the explorer can lag a few blocks behind the chain
//   3. if the explorer is down, answers badly, or fails half way, read the rest over RPC in chunks of at most 1,000 blocks
// The result is deduplicated and ordered. `source` says which path produced it, so a caller never has to guess.
//
// Explorer request, Etherscan and Blockscout style:
//   GET {explorer}/api?module=logs&action=getLogs&fromBlock=N&toBlock=M&address=A[&topic0=T][&topic0_1_opr=and&topic1=T1]...
// Logs come back with hex block numbers. Paging is by block: the next page starts at the last block seen, duplicates are dropped.
import { retry } from './retry.js';

export const MAX_LOG_RANGE = 1000;
const HEX64 = /^0x[0-9a-fA-F]{64}$/;
const toNum = (v) => {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string' || v === '') return NaN;
  return v.startsWith('0x') ? Number(BigInt(v)) : Number(v);
};
const sameHex = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

/** Reads logs from an RPC in chunks of at most 1,000 blocks (inclusive range). */
export async function rpcChunks(rpc, filter, from, to, chunk = MAX_LOG_RANGE, retryOpts = { attempts: 3 }) {
  const size = Math.min(chunk, MAX_LOG_RANGE);
  const out = [];
  for (let start = from; start <= to; start += size) {
    const q = { ...filter, fromBlock: start, toBlock: Math.min(start + size - 1, to) };
    out.push(...(await retry(() => rpc.getLogs(q), retryOpts)));
  }
  return out;
}

const key = (l) => `${String(l.transactionHash).toLowerCase()}:${Number(l.index ?? l.logIndex ?? 0)}`;
const order = (a, b) => Number(a.blockNumber) - Number(b.blockNumber) || Number(a.index ?? a.logIndex ?? 0) - Number(b.index ?? b.logIndex ?? 0);

export class LogReader {
  /**
   * @param {object} o
   * @param {{getBlockNumber: Function, getLogs: Function}} o.rpc
   * @param {string|null} [o.explorerUrl] base URL of the explorer, for example https://explorer-test.qday.info. Null means RPC only
   * @param {typeof fetch} [o.fetch]
   * @param {number} [o.fillBlocks] newest blocks always read over RPC, because the explorer can lag (default 50)
   * @param {number} [o.pageSize] logs per explorer page (default 1000)
   * @param {number} [o.timeoutMs]
   * @param {object} [o.retry] options for the bounded retry on a connection reset
   */
  constructor({ rpc, explorerUrl = null, fetch: fetchImpl = globalThis.fetch, fillBlocks = 50, pageSize = 1000, timeoutMs = 10_000, retry: retryOpts = { attempts: 3 }, log = () => {} }) {
    Object.assign(this, { rpc, fetch: fetchImpl, fillBlocks, pageSize, timeoutMs, retryOpts, log });
    this.explorerUrl = explorerUrl ? String(explorerUrl).replace(/\/+$/, '') : null;
    this.stats = { explorerRequests: 0, explorerFailures: 0, rpcCalls: 0 };
  }

  /**
   * @param {{address: string, topics?: Array<string|string[]|null>, fromBlock: number, toBlock?: number|'latest'}} q
   * @returns {Promise<{logs: object[], source: 'rpc'|'explorer+rpc', fellBack: boolean, explorerError: string|null, explorerLogs: number, rpcLogs: number, explorerPages: number, head: number}>}
   */
  async read({ address, topics = [], fromBlock, toBlock = 'latest' }) {
    const head = await retry(() => this.rpc.getBlockNumber(), this.retryOpts);
    const to = toBlock === 'latest' ? head : Math.min(Number(toBlock), head);
    const from = Number(fromBlock);
    const empty = { logs: [], source: 'rpc', fellBack: false, explorerError: null, explorerLogs: 0, rpcLogs: 0, explorerPages: 0, head };
    if (from > to) return empty;
    const filter = { address, ...(topics.length ? { topics } : {}) };
    const rpcRange = async (a, b) => {
      this.stats.rpcCalls += 1;
      return rpcChunks(this.rpc, filter, a, b, MAX_LOG_RANGE, this.retryOpts);
    };
    const explorerCapable = this.explorerUrl && topics.every((t, i) => i === 0 || !Array.isArray(t) || t.length <= 1);
    if (!explorerCapable) {
      const logs = (await rpcRange(from, to)).sort(order);
      return { ...empty, logs, rpcLogs: logs.length };
    }
    const explorerTo = to - this.fillBlocks;
    const byKey = new Map();
    let covered = from - 1; // everything up to here came from the explorer
    let explorerError = null;
    let explorerPages = 0;
    let explorerLogs = 0;
    const extraRpc = []; // single blocks with more than a page of logs
    if (explorerTo >= from) {
      try {
        const r = await this._explorerRange(address, topics, from, explorerTo);
        for (const l of r.logs) byKey.set(key(l), l);
        covered = explorerTo;
        explorerPages = r.pages;
        explorerLogs = r.logs.length;
        extraRpc.push(...r.denseBlocks);
      } catch (e) {
        this.stats.explorerFailures += 1;
        explorerError = String(e?.message ?? e).slice(0, 160);
        covered = e.coveredTo ?? from - 1; // an explorer that failed half way still gave us the earlier pages
        for (const l of e.partial ?? []) byKey.set(key(l), l);
        explorerPages = e.pages ?? 0;
        explorerLogs = byKey.size;
        this.log('explorer log read failed, using RPC for the rest', explorerError);
      }
    }
    let rpcLogs = 0;
    for (const b of extraRpc) for (const l of await rpcRange(b, b)) byKey.set(key(l), l);
    if (covered < to) {
      for (const l of await rpcRange(covered + 1, to)) {
        byKey.set(key(l), l);
        rpcLogs += 1;
      }
    }
    const logs = [...byKey.values()].sort(order);
    return {
      logs,
      source: explorerLogs > 0 || (explorerTo >= from && !explorerError) ? 'explorer+rpc' : 'rpc',
      fellBack: Boolean(explorerError),
      explorerError,
      explorerLogs,
      rpcLogs,
      explorerPages,
      head,
    };
  }

  async _explorerRange(address, topics, from, to) {
    const t0s = Array.isArray(topics[0]) ? topics[0] : [topics[0] ?? null];
    const logs = new Map();
    const denseBlocks = new Set();
    let pages = 0;
    let coveredTo = to;
    for (const t0 of t0s) {
      let cursor = from;
      for (;;) {
        let page;
        try {
          page = await this._explorerPage(address, [t0, ...topics.slice(1)], cursor, to);
        } catch (e) {
          e.partial = [...logs.values()];
          e.pages = pages;
          e.coveredTo = Math.min(coveredTo, cursor - 1); // pages before this one are complete
          throw e;
        }
        pages += 1;
        for (const l of page) logs.set(key(l), l);
        if (page.length < this.pageSize) break;
        const last = Math.max(...page.map((l) => Number(l.blockNumber)));
        if (last <= cursor) {
          denseBlocks.add(cursor); // one block holds a whole page or more: the explorer cannot page inside a block, RPC can
          cursor += 1;
        } else {
          cursor = last; // the next page starts at the last block seen, duplicates are dropped
        }
        if (cursor > to) break;
      }
    }
    return { logs: [...logs.values()], pages, denseBlocks: [...denseBlocks] };
  }

  async _explorerPage(address, topics, from, to) {
    const q = new URLSearchParams({ module: 'logs', action: 'getLogs', fromBlock: String(from), toBlock: String(to), address });
    const present = topics.map((t, i) => [i, t]).filter(([, t]) => typeof t === 'string');
    for (const [i, t] of present) q.set(`topic${i}`, t);
    for (let k = 0; k + 1 < present.length; k += 1) q.set(`topic${present[k][0]}_${present[k + 1][0]}_opr`, 'and');
    const url = `${this.explorerUrl}/api?${q}`;
    this.stats.explorerRequests += 1;
    const body = await retry(async () => {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
      try {
        const res = await this.fetch(url, { signal: ctl.signal, headers: { accept: 'application/json' } });
        if (!res.ok) throw Object.assign(new Error(`explorer answered HTTP ${res.status}`), { code: res.status >= 500 || res.status === 429 ? 'SERVER_ERROR' : 'EXPLORER_HTTP' });
        try {
          return await res.json();
        } catch {
          throw new Error('the explorer answered with something that is not JSON');
        }
      } catch (e) {
        if (ctl.signal.aborted) throw Object.assign(new Error(`the explorer did not answer within ${this.timeoutMs} ms`), { code: 'TIMEOUT' });
        throw e;
      } finally {
        clearTimeout(timer);
      }
    }, this.retryOpts);
    return this._normalize(body, address, topics);
  }

  _normalize(body, address, topics) {
    let result = body?.result;
    if (!Array.isArray(result)) {
      if (String(body?.status) === '0' && /no (logs|records|results) found/i.test(String(body?.message ?? ''))) return [];
      throw new Error(`the explorer said: ${String(body?.message ?? body?.result ?? 'unknown problem').slice(0, 100)}`);
    }
    result = result.map((it) => {
      const bn = toNum(it.blockNumber);
      const tp = (Array.isArray(it.topics) ? [...it.topics] : [it.topic0, it.topic1, it.topic2, it.topic3]);
      // The Aevum explorer always sends four topic slots and fills the unused ones with null. Drop only those at the end.
      while (tp.length && (tp[tp.length - 1] === null || tp[tp.length - 1] === undefined || tp[tp.length - 1] === '')) tp.pop();
      const li = it.logIndex === '' || it.logIndex === undefined ? 0 : toNum(it.logIndex);
      if (!HEX64.test(String(it.transactionHash)) || !Number.isFinite(bn) || !Number.isFinite(li) || tp.length === 0 || tp.some((x) => !HEX64.test(String(x))) || typeof it.data !== 'string' || !/^0x[0-9a-fA-F]*$/.test(it.data) || !/^0x[0-9a-fA-F]{40}$/.test(String(it.address))) {
        throw new Error('the explorer returned a log in a shape this reader does not understand');
      }
      return { address: it.address, topics: tp, data: it.data, blockNumber: bn, index: li, logIndex: li, transactionHash: it.transactionHash, timestamp: it.timeStamp ? toNum(it.timeStamp) : undefined };
    });
    // Never trust an explorer to have applied the filter: keep only logs that match what was asked for.
    return result.filter((l) => sameHex(l.address, address) && topics.every((t, i) => typeof t !== 'string' || sameHex(l.topics[i] ?? '', t)));
  }
}
