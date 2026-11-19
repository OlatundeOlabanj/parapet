// eth_getLogs fails above 1,000 blocks per call on Aevum (INTERFACES 1.3). Every log reader pages.
export const MAX_LOG_RANGE = 1000;

/** Reads logs for the inclusive block range, at most `chunk` (never above 1000) blocks per call. */
export async function pagedLogs(rpc, filter, { fromBlock, toBlock, chunk = MAX_LOG_RANGE }) {
  const size = Math.min(chunk, MAX_LOG_RANGE);
  const out = [];
  for (let start = fromBlock; start <= toBlock; start += size) {
    const end = Math.min(start + size - 1, toBlock);
    out.push(...(await rpc.getLogs({ ...filter, fromBlock: start, toBlock: end })));
  }
  return out;
}

export const logIndex = (l) => Number(l.index ?? l.logIndex ?? 0);
export const sortLogs = (logs) => [...logs].sort((a, b) => Number(a.blockNumber) - Number(b.blockNumber) || logIndex(a) - logIndex(b));
