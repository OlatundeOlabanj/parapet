// Bounded retries with backoff for the connection resets that rpc-test.qday.info sometimes gives (a retry works).
// Reads are safe to repeat. SENDS ARE NOT RETRIED here: if a send is cut off after the node took it, a blind second send
// is a second transaction. The engine handles that with the idempotency key and a receipt lookup instead.

import { applyNetworkFix, withNetworkHint } from './net.js';

applyNetworkFix(); // INTERFACES 1.11: any program that uses the SDK gets the IPv4 first settings

const TRANSIENT_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'ECONNABORTED', 'ETIMEDOUT', 'EPIPE', 'ENETUNREACH', 'EAI_AGAIN', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'NETWORK_ERROR', 'SERVER_ERROR', 'TIMEOUT']);
const TRANSIENT_TEXT = /ECONNRESET|socket hang up|connection (reset|closed|dropped|terminated)|reset by peer|fetch failed|network|timed? ?out|EPIPE|ETIMEDOUT|ECONNREFUSED|bad gateway|service unavailable|gateway time-?out|too many requests|\b(502|503|504|429)\b/i;

/** True for errors that are about the connection, not about what was asked. A revert or a bad argument is never transient. */
export function isTransientError(e) {
  if (!e) return false;
  if (e.simulated) return true;
  if (String(e.code ?? '') === 'CALL_EXCEPTION' || /execution reverted|revert/i.test(String(e.message ?? '')) && !/network|timed? ?out/i.test(String(e.message))) return false;
  const codes = [e.code, e.cause?.code, e.error?.code, e.info?.error?.code].map((c) => String(c ?? ''));
  if (codes.some((c) => TRANSIENT_CODES.has(c))) return true;
  const text = [e.message, e.shortMessage, e.cause?.message, e.cause?.code, e.error?.message].map((t) => String(t ?? '')).join(' ');
  return TRANSIENT_TEXT.test(text);
}

export const DEFAULT_RETRY = Object.freeze({ attempts: 4, baseMs: 250, factor: 2, maxMs: 4000, jitter: 0.2 });

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs `fn`, retrying transient errors with exponential backoff. `attempts` counts the first try, so 4 means up to
 * 3 retries, waiting about 250, 500 and 1000 ms (plus or minus `jitter`). Anything that is not transient is thrown at once.
 * After the last attempt the last error is thrown.
 * @template T
 * @param {() => Promise<T>} fn
 * @param {{attempts?: number, baseMs?: number, factor?: number, maxMs?: number, jitter?: number, sleep?: (ms:number)=>Promise<void>, random?: ()=>number, isRetryable?: (e:any)=>boolean, onRetry?: (info:{attempt:number, delayMs:number, error:any})=>void}} [opts]
 * @returns {Promise<T>}
 */
export async function retry(fn, opts = {}) {
  const o = { ...DEFAULT_RETRY, sleep: realSleep, random: Math.random, isRetryable: isTransientError, ...opts };
  const attempts = Math.max(1, Math.floor(o.attempts));
  for (let n = 1; ; n += 1) {
    try {
      return await fn();
    } catch (e) {
      if (n >= attempts || !o.isRetryable(e)) throw n >= attempts ? withNetworkHint(e) : e;
      const base = Math.min(o.maxMs, o.baseMs * o.factor ** (n - 1));
      const delayMs = Math.max(0, Math.round(base * (1 + (o.random() * 2 - 1) * o.jitter)));
      o.onRetry?.({ attempt: n, delayMs, error: e });
      await o.sleep(delayMs);
    }
  }
}

const READ_METHODS = ['call', 'getBlock', 'getBlockNumber', 'getBalance', 'getCode', 'getFeeData', 'getLogs', 'getNetwork', 'getTransaction', 'getTransactionCount', 'getTransactionReceipt', 'estimateGas'];

/**
 * Wraps an ethers style provider so every READ retries on a connection reset. Send methods (broadcastTransaction,
 * sendTransaction, send) are passed through untouched on purpose.
 */
export function retryingProvider(provider, opts = {}) {
  return new Proxy(provider, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, target);
      if (typeof v !== 'function') return v;
      if (READ_METHODS.includes(prop)) return (...args) => retry(() => v.apply(target, args), opts);
      return v.bind(target);
    },
  });
}
