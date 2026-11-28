// Thin wrapper over one or two ethers style providers.
// Reads fall back to the second endpoint when the first has a network problem.
// Broadcasts go to the primary only. If no second endpoint is configured, describe() says so.
import { DEFAULT_RETRY, isTransientError, retry } from 'parapet-sdk';
import { isNetworkError } from './util.js';

const READS = [
  'getNetwork',
  'getBlockNumber',
  'getBlock',
  'getBalance',
  'getTransactionCount',
  'getFeeData',
  'estimateGas',
  'getTransaction',
  'getTransactionReceipt',
  'call',
  'getLogs',
];

export class Rpc {
  constructor({ primary, secondary = null, primaryLabel = 'primary', secondaryLabel = 'secondary', retry: retryOpts = { attempts: 1 }, sleep }) {
    // Reads retry a connection reset with bounded backoff (250, 500, 1000 ms by default) before the second endpoint is tried.
    // attempts 1 means no retry. Sends are never retried here, the engine resolves those with the idempotency key.
    this.retryOpts = { ...DEFAULT_RETRY, ...retryOpts, ...(sleep ? { sleep } : {}) };
    this.retryStats = { retries: 0, exhausted: 0 };
    this.primary = primary;
    this.secondary = secondary;
    this.labels = { primary: primaryLabel, secondary: secondaryLabel };
    this.fallbacks = 0; // how many times a read went to the second endpoint
    for (const m of READS) {
      this[m] = (...args) => this._read(m, args);
    }
  }

  _attempt(provider, method, args) {
    return retry(() => provider[method](...args), {
      ...this.retryOpts,
      onRetry: (info) => {
        this.retryStats.retries += 1;
        this.retryOpts.onRetry?.(info);
      },
    }).catch((e) => {
      if (this.retryOpts.attempts > 1 && isTransientError(e)) this.retryStats.exhausted += 1;
      throw e;
    });
  }

  async _read(method, args) {
    try {
      return await this._attempt(this.primary, method, args);
    } catch (e) {
      if (this.secondary && (isNetworkError(e) || isTransientError(e))) {
        this.fallbacks += 1;
        return this._attempt(this.secondary, method, args);
      }
      throw e;
    }
  }

  /** Counters for diagnostics: how many reads were retried, and how many gave up after the last attempt. */
  stats() {
    return { ...this.retryStats, readFallbacks: this.fallbacks, attempts: this.retryOpts.attempts };
  }

  broadcast(raw) {
    return this.primary.broadcastTransaction(raw);
  }

  describe() {
    return {
      primary: 'configured',
      secondary: this.secondary ? 'configured' : 'not configured',
      readFallbackUsed: this.fallbacks,
    };
  }
}
