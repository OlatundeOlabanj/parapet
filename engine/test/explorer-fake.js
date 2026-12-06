// A fake explorer over a MockProvider's logs (Etherscan and Blockscout style), shared by the engine tests.
export function fakeExplorer(provider, o = {}) {
  const e = { lag: 0, cap: 1000, mode: 'ok', requests: [], fetchCalls: 0, ...o };
  e.fetch = async (url) => {
    e.fetchCalls += 1;
    const u = new URL(url);
    e.requests.push(u);
    if (e.mode === 'reset') throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
    if (e.mode === 'http500') return { ok: false, status: 500, json: async () => ({}) };
    const q = u.searchParams;
    const from = Number(q.get('fromBlock'));
    const to = Math.min(Number(q.get('toBlock')), provider.blockNumber - e.lag);
    let rows = provider.logs.filter((l) => l.blockNumber >= from && l.blockNumber <= to && l.address.toLowerCase() === q.get('address').toLowerCase());
    for (let i = 0; i < 4; i += 1) if (q.get(`topic${i}`)) rows = rows.filter((l) => String(l.topics[i]).toLowerCase() === q.get(`topic${i}`).toLowerCase());
    rows = rows.sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index).slice(0, e.cap);
    const hex = (n) => `0x${n.toString(16)}`;
    const body = rows.length
      ? { status: '1', message: 'OK', result: rows.map((l) => ({ address: l.address, topics: [...l.topics, null, null, null, null].slice(0, 4), data: l.data, blockNumber: hex(l.blockNumber), logIndex: hex(l.index), transactionHash: l.transactionHash, timeStamp: hex(1_700_000_000 + l.blockNumber) })) }
      : { status: '0', message: 'No logs found', result: [] };
    return { ok: true, status: 200, json: async () => body };
  };
  return e;
}
