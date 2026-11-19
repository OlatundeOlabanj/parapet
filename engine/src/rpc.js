// Thin wrapper over one or two ethers style providers.
// Reads fall back to the second endpoint when the first has a network problem.
// Broadcasts go to the primary only. If no second endpoint is configured, describe() says so.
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
  constructor({ primary, secondary = null, primaryLabel = 'primary', secondaryLabel = 'secondary' }) {
    this.primary = primary;
    this.secondary = secondary;
    this.labels = { primary: primaryLabel, secondary: secondaryLabel };
    this.fallbacks = 0; // how many times a read went to the second endpoint
    for (const m of READS) {
      this[m] = (...args) => this._read(m, args);
    }
  }

  async _read(method, args) {
    try {
      return await this.primary[method](...args);
    } catch (e) {
      if (this.secondary && isNetworkError(e)) {
        this.fallbacks += 1;
        return this.secondary[method](...args);
      }
      throw e;
    }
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
