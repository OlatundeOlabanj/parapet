// Wraps a real ethers provider so the tests can (a) record every getLogs range and every
// broadcast, and (b) lose the answer to a broadcast the way a flaky network does.
// The transaction itself is always really sent (or really not sent) on the real chain.
const never = () => new Promise(() => {});

export function probe(inner) {
  const stats = { logRanges: [], broadcasts: 0, hashes: [] };
  const fault = { mode: null, once: true };

  const wrapped = new Proxy(inner, {
    get(target, prop) {
      if (prop === 'getLogs') {
        return async (f) => {
          stats.logRanges.push({ from: f.fromBlock, to: f.toBlock });
          return target.getLogs(f);
        };
      }
      if (prop === 'broadcastTransaction') {
        return async (raw) => {
          stats.broadcasts += 1;
          const mode = fault.mode;
          if (mode && fault.once) fault.mode = null;
          if (mode === 'timeout_before_broadcast') {
            // The request never reached the node.
            throw Object.assign(new Error('timeout: request to the RPC timed out'), { code: 'TIMEOUT' });
          }
          if (mode === 'hang_before_broadcast') return never(); // the process dies here, nothing was sent
          const resp = await target.broadcastTransaction(raw);
          stats.hashes.push(resp.hash);
          if (mode === 'drop_after_broadcast') {
            // The node got it and mined it. The answer never came back.
            throw Object.assign(new Error('fetch failed: connection reset by peer'), { code: 'ECONNRESET' });
          }
          if (mode === 'hang_after_broadcast') return never(); // the process dies here, the tx is on its way
          return resp;
        };
      }
      const v = target[prop];
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  return { provider: wrapped, stats, fault };
}
