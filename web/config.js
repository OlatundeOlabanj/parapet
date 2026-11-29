/* The one config file. Switch between the mock and the live contracts and engine here.
   mode "mock": every screen runs on js/mock.js and shows a visible "Demo data" label.
   mode "live": reads the vault and registry on chain 44005 and calls the engine API.
   Addresses come from config/addresses.json after Account 1 deploys. Fill them in below,
   or pass them as a query string: index.html?vault=0x...&registry=0x...&engine=http://localhost:8787
   Network facts (INTERFACES.md 1.3): Shanghai EVM, legacy transactions, HTTPS polling only (no push connections),
   eth_getLogs in chunks of at most 1,000 blocks.
   No keys or tokens belong in this file. */
(function (root) {
  'use strict';
  var q = {};
  if (root.location && root.location.search) {
    root.location.search.slice(1).split('&').forEach(function (p) {
      var kv = p.split('='); if (kv[0]) q[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || '');
    });
  }
  var live = q.mode === 'live' && q.defaults !== 'off'; /* defaults=off: no built in addresses, for testing a bare page */
  var cfg = {
    mode: q.mode === 'live' || q.mode === 'mock' ? q.mode : 'mock',
    engineUrl: q.engine || 'http://localhost:8787',
    merchantUrl: q.merchant || 'http://localhost:8788',
    chain: {
      chainId: 44005,
      chainIdHex: '0xabe5',
      name: 'QDay Aevum Testnet',
      rpc: q.rpc || 'https://rpc-test.qday.info',
      explorer: 'https://explorer-test.qday.info',
      explorerApi: q.explorerApi || 'https://explorer-test.qday.info', /* the log reader asks here first, 'off' turns it off */
      nativeSymbol: 'tQDAY'
    },
    token: { address: '0x456569838f1d43009A91ebA4263147Afd7233483', decimals: 6, symbol: 'tUSD8' },
    vault: { address: q.vault || (live ? '0xa7e10A06D1a333BA7437712833595Fb4aeBfC288' : null), deployBlock: Number(q.vaultBlock || (live ? 4369287 : 0)) }, /* live mode defaults to the deployment of 25 Nov 2026 (docs/DEPLOYMENTS.md); mock mode never touches a chain */
    registry: { address: q.registry || (live ? '0xF756983908E96f4EcAb19DB22338290FaFCE83bF' : null), deployBlock: Number(q.registryBlock || (live ? 4369287 : 0)) },
    viewOwner: /^0x[0-9a-fA-F]{40}$/.test(q.owner || '') ? q.owner : null, /* a read only view of one owner's vault, no wallet needed */
    mockStepDelay: q.step != null ? Number(q.step) : 650,
    mockLatency: q.latency != null ? Number(q.latency) : 120,
    feedbackUrl: q.feedback || null, /* the owner fills this in for the tester tour (T3.14) */
    ethersUrl: 'https://cdn.jsdelivr.net/npm/ethers@6.13.4/dist/ethers.umd.min.js'
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = cfg;
  root.PARAPET_CONFIG = cfg;
})(typeof window !== 'undefined' ? window : globalThis);
